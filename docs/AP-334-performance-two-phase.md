# AP-334 性能概览两阶段聚合改造

## 问题

`spApiPerformance_GetOverview` 结果集 3 在同一次扫描上同时计算 `ROW_NUMBER()` 与 `COUNT_BIG(*) OVER (PARTITION BY ...)`，生成宽 Worktable。24 小时窗口约 12 万行时，原查询 Worktable 逻辑读 255,777，CPU 1,121 ms。

AP-330 曾直接上线两阶段 SQL，但在 SqlClient 默认会话（ARITHABORT OFF）下发生计划退化。本单不采用强制索引或计划提示，改为去掉 `COUNT_BIG OVER`：先 `GROUP BY` 得到每组样本数，再独立 `ROW_NUMBER` 定位最近秩分位，最后按目标行号连接，避免双窗口函数共享排序。

## 同口径实测

环境：线上 SQL Server，24h 窗口；sqlcmd 显式设置 `ARITHABORT OFF`、`ANSI_NULLS ON`、`QUOTED_IDENTIFIER ON`，与 SqlClient 默认会话一致。查询预热后执行，`SET STATISTICS TIME/IO ON`。

| 指标 | 改造前 | 改造后 | 变化 |
|---|---:|---:|---:|
| CPU | 1,121 ms | 678 ms | -39.5% |
| 耗时 | 387 ms | 210 ms | -45.7% |
| Worktable 逻辑读 | 255,777 | 0 | 消除 |
| ApiLogs 逻辑读 | 1,535 | 3,072 | 两阶段各扫描一次 |
| 返回口径 | 最近秩 P50/P95/P99 | 相同 | 无变化 |

复现脚本逻辑：`DECLARE @FromMs = DATEDIFF_BIG(millisecond,'1970-01-01',DATEADD(hour,-24,SYSUTCDATETIME()))`，分别执行原结果集 3 与文档内两阶段查询，比较执行计划统计和各端点分位数。带搜索词分支保留 `Path LIKE @Pattern OR RouteTemplate LIKE @Pattern` 语义。

## 索引评估

保留 `IX_ApiLogs_Perf_RequestedAt_Cover`（RequestedAtUnixMs，包含 Id/Method/DurationMs/Succeeded/StatusCode/RequestedAtUtc/RoutePath），不新增索引。新方案每个阶段均覆盖读取；新增 `(Method,RoutePath,DurationMs)` 键索引会扩大所有日志写入成本，而当前 210 ms 已满足目标，暂不采用。

## 验证

- `dotnet test ... --filter "FullyQualifiedName~Ap330PerformanceTests|FullyQualifiedName~ApiPerformanceTests"`：14/14 通过。
- 覆盖空窗口、搜索/不搜索、最近秩分位、Top10、排序分页和慢请求清理回归。
- 上线后以 `/api/performance?range=24h` 在应用会话复测，要求 200 且耗时 < 300 ms。
