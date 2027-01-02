# AP-393 SQL 性能概览（spSqlPerformance_GetOverview）性能优化

## 问题

线上只读探测（2027-01-02，24h 窗口，`/api/sql-performance?range=24h&pageSize=40&sortBy=p95&sortDir=desc`）：

- `GET /api/sql-performance` 8 次调用 avg 2647.9 ms、p95/max 5224 ms；慢请求 Top5 全部是该接口。
- `dbo.spSqlPerformance_GetOverview` 8 次执行 avg 2568.1 ms、p50 3100 ms、p95 5190 ms，**4 次失败**；
  `dbo.spApiPerformance_GetOverview` 12 次执行 avg 503.8 ms、p95 856 ms，**5 次失败**。
- 失败样本错误一致：`System.InvalidOperationException: Invalid operation. The connection is closed.`
  （Operation=`CleanupExecuteReaderAsync`），发生在 Dapper `QueryMultipleAsync` 读取多结果集后的清理阶段。

根因：

1. 表 `[system].[DatabaseObjectExecutionLogs]` 只有 `ExecutedAtUnixMs` 单列索引（另有 ObjectName、DurationMs 索引），
   时间窗口聚合要读 ObjectType / ObjectName / DurationMs / Succeeded / Id，只能逐行键查找回表；表含
   `ErrorMessage`（NVARCHAR(1000)）与 `ParametersJson`（NVARCHAR(MAX)）大字段，24h 约 42 万行，代价高。
2. `#filtered` 把宽行整行写入 tempdb，后续两次窗口排序 + TOP50 再排序都反复读写 tempdb。
3. `StoredProcedureQuery.ExecuteAsync` 未把 `CancellationToken` 传入 Dapper 命令，且 `using var results`
   同步释放 GridReader；请求取消/结束时异步读取仍在清理，出现 connection closed 失败样本。

## 改造

1. **覆盖索引**（`backend/api/Migrations/Tables/DatabaseObjectExecutionLogs.sql`）：
   `IX_DatabaseObjectExecutionLogs_Perf_Cover (ExecutedAtUnixMs) INCLUDE (Id, ObjectType, ObjectName, DurationMs, Succeeded)`，
   窗口扫描与聚合全程覆盖索引不回表。新库由 Tables 脚本直接创建；存量库因 `RewriteExistingObjects=true` 且该索引为
   Tables 脚本中「新增索引」，运行器会照常执行（已存在的 CREATE TABLE 改写为 SELECT 1，不跳过新增索引）。
2. **窄表 + 单次排序**（`spSqlPerformance_GetOverview.sql`）：
   - `#filtered` 只保留统计列 `(Id, ExecutedAtUnixMs, ObjectType, ObjectName, DurationMs, Succeeded)`；
   - 全局 P50/P95/P99 保持最近秩口径（第 `ceil(p*n)` 个样本），基于窄表单次 `ROW_NUMBER`；
   - Top50 排序走窄表，命中后按 `Id` 回表取 `Operation` / `ErrorMessage`（仅 50 行）；
   - 三个结果集列名 / 列顺序 / 数值语义不变（`Program.Startup` 与 `TestDatabase` 结果集契约无需改动）。
3. **多结果集读取生命周期**（`backend/api/Infrastructure/StoredProcedureQuery.cs`）：
   - 使用 `CommandDefinition` 把 `CancellationToken` 传入命令；
   - `await using var results` 异步释放 GridReader，在连接关闭前完成异步清理，避免 `CleanupExecuteReaderAsync` 竞争。

## 验证

- `bash scripts/local-check.sh` 第 1 步 once 守卫：OK（42 个 once 脚本）。
- `dotnet run --project backend/tools/SpLint/SpLint.csproj -c Release -- backend/api/Migrations/StoredProcedures`：4 个存储过程脚本 OK。
- `dotnet build backend/api/api.csproj -c Release -p:AnalysisLevel=latest -warnaserror`：0 警告 0 错误。
- `dotnet test backend/tests/api.tests/api.tests.csproj -c Release`：
  - `Ap393SqlPerformanceTests` 3/3 通过（覆盖索引存在性、全局最近秩分位数、Top50 宽列回取）；
  - `StoredProcedureTests` + `Ap346DatabaseObjectPerformanceTests` 17/17 通过；
  - 全量后端单测通过（见工单 comment 实测结果）。
- 上线后以同一 `/api/performance`、`/api/sql-performance` 采样，实测对比写入工单 comment。
