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

## 第二轮（第一轮部署后线上复核不通过，返工）

2027-01-02 第一轮随 release `20270102T021740Z`（RELEASE-42）上线后，TestAgent 正式环境复核结论不通过：

1. **耗时未降反升**：部署后 `spSqlPerformance_GetOverview` 39 次执行 avg 3684.7 ms、p50 3472 ms、max 10726 ms
   （优化前基线 avg 2568.1 ms / p50 3100 ms / p95 5190 ms）。线上分段 `SET STATISTICS TIME ON` 剖析（24h 430k 行 / 232 对象）：
   - 对象级 `ranked` 双窗口（`ROW_NUMBER() OVER (PARTITION BY ObjectType, ObjectName ORDER BY DurationMs, Id)` +
     `COUNT(*) OVER (PARTITION BY ObjectType, ObjectName)`）按 NVARCHAR(32)+NVARCHAR(256) 分区：**CPU 16683 ms / elapsed 2819 ms**，主瓶颈；
   - 对比：两阶段（Agg + 单 ROW_NUMBER，原键）1833 ms；`PERCENTILE_DISC OVER (PARTITION BY ...)` 5247 ms（更差，否决）；
     **INT 代理键分区 278 ms（CPU 1966 ms）**，旧新对象结果 232 行逐行一致（EXCEPT 双向 0、CHECKSUM 差 0）。
2. **失败样本未根治**：部署后新增 2 条 `CleanupExecuteReaderAsync: The connection is closed.` 失败
   （Id 1038370 `02:25:42` 5679 ms ↔ ApiLog `02:25:42.598 GET /api/sql-performance 5680 ms 200`；
   Id 1038389 `02:25:48` 1742 ms ↔ ApiLog `02:25:48.559 1743 ms 200`）。
   根因：三个性能控制器用 `SingleFlight.RunAsync(key, token => cache.GetOrCreateAsync(..., innerToken => service.GetAsync(...)))`，
   `SingleFlight.ExecuteAsync` 以 `factory(CancellationToken.None)` 让工厂任务脱离首个请求继续执行，而闭包捕获的是
   **请求作用域** `AppDbContext`（Scoped），`StoredProcedureQuery` 又借用 `db.Database.GetDbConnection()`；
   请求结束→作用域释放→DbContext Dispose 关闭连接，后台异步 reader 清理（`EndExecuteReaderAsync`）仍在收尾 → 抛 connection closed。
   第一轮的 `await using` 只改释放顺序、未改连接归属，故无效；前端 `usePagedLogQuery` 在依赖变化时 `abort()` 旧请求会放大竞态。

### 第二轮改动

1. **连接归属脱钩**（`backend/api/Infrastructure/StoredProcedureQuery.cs`）：
   不再借用 `db.Database.GetDbConnection()`，改为 `db.Database.GetConnectionString()` 取连接串后每次 `new SqlConnection(connectionString)`，
   由 `ExecuteAsync` 独占 `OpenAsync` / `CloseAsync` / `DisposeAsync`，读取生命周期与请求作用域完全无关（`await using var results` 保留）。
2. **INT 代理键分区**（`spSqlPerformance_GetOverview.sql`）：
   `SELECT IDENTITY(INT,1,1) AS ObjectKey, ObjectType, ObjectName INTO #object_keys FROM (SELECT DISTINCT ObjectType, ObjectName FROM #filtered) k;`
   然后 `#filtered f INNER JOIN #object_keys k ON k.ObjectType = f.ObjectType AND k.ObjectName = f.ObjectName`，
   窗口改为 `PARTITION BY k.ObjectKey ORDER BY f.DurationMs, f.Id`，聚合结果按 `r.ObjectKey` 回连 `#object_keys` 输出 `ObjectType / ObjectName`；
   三个结果集契约、最近秩口径 `CEILING(sample_count * p)`、按量排序分页与 Top50 回表语义均不变。
3. **回归测试**（`Ap393SqlPerformanceTests` 增至 5 项）：
   新增多对象/含失败样本的代理键分区聚合与分页断言（对象级 P50/P95/P99/Max/Executions/Failed/Average 与全局汇总），
   以及连接生命周期断言（DbContext Dispose、其底层连接 State=Closed 后 `SqlPerformanceService.GetAsync` 仍成功返回）。

### 第二轮验证

- 本地：once 守卫 OK（42）、SpLint 4 个脚本 OK、`dotnet build -warnaserror` 0 警告 0 错误、后端全量单测通过（含 Ap393 5/5）。
- 线上复测目标（同一组接口）：24h 窗口 `spSqlPerformance_GetOverview` avg < 1 s、p95 明显下降、部署后新增失败样本 0；最终对比报告写入工单 comment。
