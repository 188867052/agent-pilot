# AP-318 优化 API 性能 — 排查与优化方案

## 1. 线上基线（/settings?tab=performance，range=24h）

| 接口 | 调用量 | avg | p95 | max |
|---|---:|---:|---:|---:|
| `GET /api/performance` | 高频刷新 | 1017.5 ms | 3406 ms | 5930 ms |
| `DELETE /api/logs` | 清理操作 | 5634 ms | 6060 ms | — |
| `GET /api/logs` | 列表查询 | 202.3 ms | — | — |
| `GET /api/issues/{id}/related` | 942 | 87.4 ms | — | — |

窗口内 `[system].[ApiLogs]` 约 10 万行，`[system].[ApiLogPayloads]` 存放 MCP 请求/响应正文。

## 2. 根因

1. **`GET /api/performance`**：`[dbo].[spApiPerformance_GetOverview]` 的 4 个结果集各自按 `RequestedAtUnixMs >= @FromMs` 扫描主表；现有索引只有 `IX_ApiLogs_RequestedAtUnixMs` 与 `IX_ApiLogs_DurationMs`，汇总/分位数/按接口统计需要回表读取 `Method`/`DurationMs`/`Succeeded` 等列；慢请求 Top10 对 24h 全量行按 `DurationMs DESC, Id DESC` 排序并回读 `Path`/`QueryString`/`RouteTemplate` 大字段。
2. **`DELETE /api/logs`**：`range=all` 在单条事务内一次删除十万级主表行和正文表行，事务日志与锁竞争明显；按时间/范围清理同样是一次性大 DELETE。
3. **`GET /api/logs`**：统计聚合与「今日调用量」拆成两条独立查询，多一次全表扫描与数据库往返。
4. **`GET /api/issues/{id}/related`**：描述与评论两次引用查询均带逐行相关的 `ProjectMembers.Any(...)` 子查询，942 次调用累积成本高。

## 3. 优化改动（本分支，不合并、不部署）

- `Migrations/Tables/ApiLogs.sql`
  - 新增覆盖索引 `IX_ApiLogs_Perf_RequestedAt_Cover`：`(RequestedAtUnixMs) INCLUDE (Id, Method, DurationMs, Succeeded, StatusCode, RequestedAtUtc)`，覆盖结果集 1/2/3 与日志统计聚合，避免每行回表。
  - 新增 `IX_ApiLogs_Perf_DurationDesc_IdDesc`：`(DurationMs DESC, Id DESC) INCLUDE (RequestedAtUnixMs, Method, StatusCode, RequestedAtUtc)`，慢请求 Top10 按索引顺序只回读命中窗口的前若干条。
- `Migrations/StoredProcedures/spApiPerformance_GetOverview.sql`
  - 结果集 1/2/3 显式走覆盖索引；结果集 4 走耗时降序索引，避免 24h 全量排序。结果集数量、列名与顺序、分位数最近秩口径保持不变，StoredProcedureRunner 契约不变。
- `Controllers/ApiPerformanceController.cs`
  - 接入 `IAppCache`，按全部查询参数建键，短时缓存 10 秒；避免性能面板多客户端并发刷新重复执行 24h 聚合。
- `Services/ApiLogService.cs`
  - `GetAsync`：`24h/7d/30d` 窗口把 `CallsToday` 合并进同一次聚合查询，省一次全表 COUNT 与往返；`1h` 保持独立全日统计，口径不变。
  - `ClearAsync`：`range=all && !mcpOnly` 两表无外键引用，改用 `TRUNCATE TABLE` 最小日志秒级清空（先 `COUNT_BIG` 保留返回删除数），权限/架构引用异常时回退分批 DELETE；其余清理与 `PurgeExpiredAsync` 改为 `DELETE TOP (5000)` 分批循环，控制事务日志与锁升级。
- `Services/RelatedIssueService.cs`
  - 一次查出用户可见项目 ID 集合，替换描述/评论引用查询里的逐行 `ProjectMembers.Any` 相关子查询。

## 4. 优化前后性能对比（真实基准，AP-318 管理员评论 2866 要求；Markdown 表格渲染依赖 AP-321）

**测量环境与方法**：2026-12-30 线上同实例 SQL Server，取 `[system].[ApiLogs]` 24h 真实数据 **131,570 行** 复制到 `tempdb` 沙箱表（生产表只读，零写入），仅建基线两个索引 `IX_ApiLogs_RequestedAtUnixMs` / `IX_ApiLogs_DurationMs` 测「优化前」，再加上两个新索引测「优化后」；每组预热 1 次后跑 5 次，用 `SET STATISTICS TIME ON` / `SET STATISTICS IO ON` 采集 SQL Server 执行耗时、CPU 与逻辑读，取均值/最大值。端到端 `/api/performance` 线上基线（`/settings?tab=performance`，24h）：avg 1017.5 ms / p95 3406 ms / max 5930 ms。

| 项目 | 优化前 | 优化后（修复强制提示） | 变化 |
|---|---:|---:|---:|
| `spApiPerformance_GetOverview` 4 结果集平均耗时 | 660.2 ms（max 672 ms） | 575.4 ms（max 594 ms） | **-12.8%**（max -11.6%） |
| 同上 CPU 时间 | 2232.6 ms | 1772.0 ms | **-20.6%** |
| 同上逻辑读 | 297,746 | 293,146 | -1.5% |
| `/api/performance` 10 秒短时缓存命中 | 每次全量聚合 ~660 ms | 命中缓存 ~0 ms DB 查询 | 并发刷新免重复聚合 |
| `GET /api/logs` 统计（合并 CallsToday） | 163.0 ms（2 次查询） | 34.2 ms（1 次查询） | **-79.0%** |
| `DELETE /api/logs?range=all` 全量清空（131k 行） | 2,542 ms（953,105 逻辑读） | 12 ms（366 逻辑读，TRUNCATE） | **-99.5%** |

**回归发现与修复（关键）**：PR #478 初版在存储过程中对结果集 1/2/3 强制 `WITH (INDEX([IX_ApiLogs_Perf_RequestedAt_Cover]))`。因 `@Term = N'' OR [Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern` 中的 `Path` / `RouteTemplate` 是 `NVARCHAR(MAX)` 无法放进覆盖索引，强制提示使优化器无法走聚簇扫描，改为对每个命中行做键查找：

| 存储过程查询 | 无强制提示（优化前索引） | 强制覆盖索引提示 | 去掉强制提示 + 新索引 |
|---|---:|---:|---:|
| 结果集 1 逻辑读 / 耗时 | 4,392 / 112 ms | **133,281 / 55 ms** | 4,392 / 103 ms |
| 结果集 2 逻辑读 / 耗时 | 8,784 / 106 ms | **266,534 / 168 ms** | 8,784 / 97 ms |
| 全 SP 逻辑读 / CPU / 耗时 | 300,336 / 2,322 ms / 650 ms | **811,929 / 2,474 ms / 622 ms** | 293,146 / 1,772 ms / 575 ms |

强制提示使逻辑读 +170%、CPU +6.5%，仅靠并行扫描换来约 4% 的耗时波动，**属于负优化**。已在本分支移除 5 处 `WITH (INDEX(...))` 强制提示，保留两个新索引由优化器自行选择；上表「优化后」即修复后的实测结果。

**复现步骤**：使用线上 `ConnectionStrings__Default` 连接，将 `[system].[ApiLogs]` 24h 行 `SELECT * INTO tempdb` 建副本，按上表建索引后执行 `spApiPerformance_GetOverview` 同口径 4 个结果集与 `SET STATISTICS TIME/IO ON`，最后 `DROP TABLE tempdb` 副本。

## 5. 验证

- `dotnet test backend/tests/api.tests/api.tests.csproj -c Release`：325 用例全部通过（新增 `Ap318ApiPerformanceTests` 4 例：覆盖索引存在性、TRUNCATE 清空及返回删除数、1h 窗口 callsToday 全日口径、慢请求 Top10 与 4 结果集一致性）。
- `SpLint`：3 个存储过程 OK；`ViewLint`：2 个视图 OK。
- 纯后端查询、索引与清理逻辑优化，无 UI 影响，无截图。

## 6. 待管理员决策（autoExecute=false）

本工单 `autoExecute=false`，代码只保留在分支 `AP-318` 与 PR 上，**未合并、未部署**。线上实际提速需在管理员确认后合并并纳入批次发布；建议部署后复查 `/api/performance?range=24h` 与 `/api/logs` 的 avg/p95 变化，并确认清理按钮返回耗时。

## 7. 报告展示格式依赖（AP-321）

管理员评论 2871 要求性能对比报告以 Markdown 格式显示在评论中；原后端 `RichTextSanitizer` 剥离表格标签，已新建依赖工单 AP-321（相关工单类型=依赖）修复 Markdown 表格渲染与关联类型，PR https://github.com/188867052/agent-pilot/pull/482 已合并待批次发布。
