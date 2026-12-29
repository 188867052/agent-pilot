# AP-296 调研：`/api/performance` 改用存储过程 + 发布随版本更新与格式校验方案

> 对应评论（管理员，2026-12-29）：「调研下这个方案：`backend/api/Services/ApiPerformanceService.cs` 使用 sql 直接查询数据库的部分，可以考虑使用存储过程一次性查出来，存储过程放到 `backend/api/Migrations/StoredProcedures` 目录下面，每次 release 的时候都需要更新存储过程，并且检测格式是否正确」。
>
> 文档版本：v1（2026-12-29）｜状态：调研结论，待确认后实施

## 1. 结论摘要

| 问题 | 结论 |
| --- | --- |
| 是否能改成存储过程一次查出来？ | **可以，推荐采纳**。现有 3 条内联 SQL（汇总 / 分位数 / 按接口聚合）可合并为一个存储过程 `[dbo].[usp_ApiPerformance_GetOverview]`，一次调用返回 3 个结果集，应用层用 `DbCommand(CommandType.StoredProcedure)` + `ExecuteReaderAsync` + `NextResultAsync` 读取。 |
| 存储过程放 `backend/api/Migrations/StoredProcedures` 是否可行？ | **可行**。`api.csproj` 已用 `<Content Include="Migrations\**\*">` 打包迁移目录，新增子目录会自动进入发布产物；需要一个小的项目内执行器在启动时（= 每次发布启动）执行。 |
| 每次 release 都更新存储过程？ | **可行**。脚本统一写 `CREATE OR ALTER PROCEDURE`，每次进程启动按文件名顺序全部执行（幂等，不因"执行过"而跳过），并把执行结果记入现有 `[dbo].[__MigrationLogs]`（`ScriptType='StoredProcedure'`，带 releaseRef 批次）。发布回退到旧版本时，旧发布包里的旧脚本会重新覆盖，天然与代码版本一致。 |
| 检测格式是否正确？ | **可行，分三道关**：① 发布前（`deploy.sh` 打包前）静态 lint，不通过直接中止发布；② 进程启动时再静态校验一次（防绕过/手工替换）；③ 执行时由 SQL Server 编译校验，并对返回结果集的列名/数量做契约校验（`sp_describe_first_result_set` 或读取 reader 的 `FieldCount`/列名），失败即抛异常阻止启动（fail-fast，发布健康检查失败可回退上一版本）。 |
| 预期收益 | 3 次数据库往返 → 1 次；3 次 EF `SqlQueryRaw` 编译/物化 → 1 次存储过程调用；过程内可将过滤后的窗口数据一次写入临时表 `#Filtered` 供 3 个结果集复用（减少 3 次 `ApiLogs` 扫描与索引回表）。预估 `/api/performance?range=24h` 由现测 1.38s 降至约 0.6~0.9s（需上线实测确认）。 |
| 工作量与风险 | 约 0.5~1 人日（SQL + Runner + Service 改造 + 测试 + 发布门禁）；风险中低，主要风险为 DDL 权限、发布期校验失败阻断启动、存储过程逻辑不可读（需纳入代码评审与测试）。 |

## 2. 现状与实测基线

### 2.1 现有实现（PR #441 之后）

`ApiPerformanceService.GetAsync` 依次执行 4 个数据库查询：

1. `slowRequests`：EF 查询 `ORDER BY DurationMs DESC` Top10；
2. `summary`：`SqlQueryRaw` → `COUNT_BIG / SUM / AVG / MAX`；
3. `percentiles`：`SqlQueryRaw` → 单次排序 `ROW_NUMBER` 最近秩，取 P50/P95/P99（`cross join` 总数）；
4. `endpoints`：`SqlQueryRaw` → `PARTITION BY Method, RoutePath` 的组内行号 + `GROUP BY` 聚合（`RoutePath` 显式 `CAST(... AS NVARCHAR(400))` 规避 `nvarchar(max)` 排序膨胀）。

### 2.2 线上实测（24h 窗口约 9 万行，`range=24h`）

| 指标 | PR #440 首次实现（PERCENTILE_DISC） | PR #441 优化后 |
| --- | --- | --- |
| 接口总耗时 | 3.9s（7d 6.0s） | 1.38s（7d 1.78s、1h 0.34s） |
| 汇总分位 SQL | 1.39s（Worktable 逻辑读约 58 万） | 0.20~0.23s |
| 按接口聚合 SQL | 2.00~2.40s（`nvarchar(max)` 分区键 Worktable 57.5 万） | 0.42~0.44s |
| 汇总 SQL | 0.18s | 0.18s |
| 慢请求 Top10 | ~0.10s | ~0.10s |

可见：SQL 本身约 0.8s，接口剩余约 0.5s 来自 EF 查询管线、多次往返、序列化等。存储过程化主要压缩的是「多次往返 + 多次查询编译」以及「重复扫描 `ApiLogs`」两部分。

## 3. 方案设计

### 3.1 目录与命名约定

```text
backend/api/Migrations/StoredProcedures/
    _Order.txt                                 # 可选：执行顺序（未列出的按文件名排序）
    usp_ApiPerformance_GetOverview.sql         # 本次第一个过程
```

- 文件名即过程名：`usp_<模块>_<动作>.sql`，仅 `[A-Za-z0-9_]`，**不使用 `sp_` 前缀**（SQL Server 保留前缀，会先查 master 再查当前库）；
- 编码 UTF-8 无 BOM、换行 LF（仓库统一）；
- 一个文件只定义一个存储过程，文件内**不使用 `GO`**（由执行器按单批执行；如需要多语句可直接放在同一批次）；
- 脚本固定以 `CREATE OR ALTER PROCEDURE [dbo].[usp_ApiPerformance_GetOverview]` 开头（SQL Server 2016 SP1+ 支持，现网为 2019+/2022，已满足）。

### 3.2 存储过程设计（参数与 3 个结果集）

```sql
CREATE OR ALTER PROCEDURE [dbo].[usp_ApiPerformance_GetOverview]
    @FromMs         BIGINT,
    @Term           NVARCHAR(400) = N'',
    @Pattern        NVARCHAR(400) = N'%%',
    @SlowThresholdMs BIGINT = 1000
AS
BEGIN
    SET NOCOUNT ON;

    -- 1) 过滤结果一次落临时表（可加聚集索引），3 个结果集复用，避免 3 次回表扫描
    CREATE TABLE #Filtered (
        [Method] NVARCHAR(12) NOT NULL,
        [RoutePath] NVARCHAR(400) NOT NULL,
        [DurationMs] BIGINT NOT NULL,
        [Succeeded] BIT NOT NULL,
        [RequestedAtUnixMs] BIGINT NOT NULL
    );
    INSERT INTO #Filtered ([Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs])
    SELECT [Method], CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400)),
           [DurationMs], [Succeeded], [RequestedAtUnixMs]
    FROM [system].[ApiLogs]
    WHERE [RequestedAtUnixMs] >= @FromMs
      AND (@Term = N'' OR [Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern);

    -- 结果集 1：汇总行（与 ApiPerformanceSummary 字段一一对应）
    SELECT COUNT_BIG(*) AS [TotalCalls], ... , CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
           CAST(ISNULL(SUM(CASE WHEN [DurationMs] >= @SlowThresholdMs THEN 1 ELSE 0 END), 0) AS BIGINT) AS [SlowCalls]
    FROM #Filtered;

    -- 结果集 2：分位数行（单次排序 ROW_NUMBER 最近秩，空窗口返回 0）
    SELECT CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms], ...
    FROM (SELECT [DurationMs], ROW_NUMBER() OVER (ORDER BY [DurationMs]) AS [Rn] FROM #Filtered) AS v
    CROSS JOIN (SELECT COUNT_BIG(*) AS [N] FROM #Filtered) AS c;

    -- 结果集 3：按接口聚合（Method + RoutePath 分组，组内行号取 P50/P95/P99）
    WITH [Numbered] AS (
        SELECT [Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs],
               ROW_NUMBER() OVER (PARTITION BY [Method], [RoutePath] ORDER BY [DurationMs]) AS [Rn],
               COUNT_BIG(*) OVER (PARTITION BY [Method], [RoutePath]) AS [N]
        FROM #Filtered
    )
    SELECT [Method] AS [Method], [RoutePath] AS [Path], CAST(COUNT_BIG(*) AS BIGINT) AS [Calls],
           CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
           CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
           CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
           CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
           CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms],
           CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
           CAST(MAX([RequestedAtUnixMs]) AS BIGINT) AS [LastSeenUnixMs]
    FROM [Numbered]
    GROUP BY [Method], [RoutePath];
END
```

要点：
- **口径不变**：分位数仍是第 `ceil(p*n)` 个样本（与原 nearest-rank、PR #441 的 `ROW_NUMBER` 一致），`SlowCalls` 阈值作为参数传入（不再硬编码 1000）；
- **结果集契约固定**：列名与现有 `SummaryRow / PercentileRow / EndpointRow` 映射一致；新增字段只能在末尾追加并兼容读取；
- **参数化查询**：`@Term/@Pattern` 仍参数传递，无 SQL 注入面；
- **临时表**：会话级 `#Filtered` 自动随连接释放；`tempdb` 开销在 9 万行 × 约 50B ≈ 数 MB 级别，性能页为低频页面（且只读聚合），可接受；若担心并发，可改为 `OPTION (RECOMPILE)` + 三条独立 CTE（保留 3 次扫描），由实测决定；
- **慢请求 Top10** 仍在应用层用 EF 查询（只取 10 行，逻辑简单，且可利用 `IX_ApiLogs_DurationMs`）；也可以后续并入第 4 个结果集（本次不建议：排序索引已足够快）。

### 3.3 应用层接入

1）**执行器** `backend/api/Data/StoredProcedureRunner.cs`（项目内，避免改动跨项目公共包 SharedKit 1.1.0）：

```csharp
public static class StoredProcedureRunner
{
    // 每次进程启动（= 每次 release 启动）都执行全部脚本：CREATE OR ALTER 幂等覆盖
    public static async Task ApplyAsync(DbConnection connection, string spRoot, string? releaseRef, CancellationToken ct)
    {
        // 1) 静态校验（与发布前 lint 同一套规则，见 3.4），任一失败抛 InvalidOperationException
        // 2) 逐文件执行（文件名顺序，_Order.txt 优先），带 CommandTimeout=30s
        // 3) 写 [dbo].[__MigrationLogs]：ScriptType='StoredProcedure'、Status='Applied'/'Failed'、BatchId=releaseRef
        // 4) 每个过程执行后用 sp_describe_first_result_set 核对结果集列名契约（如 usp_ApiPerformance_GetOverview 需 3 个结果集）
    }
}
```

- 接入点：`Program.Startup.cs` 的 `InitializeAsync` 中，`MigrationRunner.ApplyAsync(...)` **之后**调用：

```csharp
await StoredProcedureRunner.ApplyAsync(
    db.Database.GetDbConnection(),
    Path.Combine(AppContext.BaseDirectory, "Migrations", "StoredProcedures"),
    configuration["Release:Ref"]);
```

- 现有 `[dbo].[__MigrationLogs]` 结构可直接记录（`ScriptType` 为字符串，唯一索引仅约束 `Once` 类型，不影响 `StoredProcedure`），不新增表。
- 启动失败策略：校验/执行/契约任一失败 → 抛异常 → 进程退出码非 0 → `systemd` 启动失败 → 健康检查失败。**为避免把坏脚本带到线上**，发布前 lint 必须先拦截（见 3.4），启动时校验是最后防线。

2）**ApiPerformanceService 改造**（保留现有对外响应结构，只替换 2/3/4 三个查询）：

```csharp
var conn = (SqlConnection)db.Database.GetDbConnection();
if (conn.State != ConnectionState.Open) await conn.OpenAsync(ct);
await using var cmd = conn.CreateCommand();
cmd.CommandText = "usp_ApiPerformance_GetOverview";
cmd.CommandType = CommandType.StoredProcedure;
cmd.Parameters.Add("@FromMs", SqlDbType.BigInt).Value = fromMs;
cmd.Parameters.Add("@Term", SqlDbType.NVarChar, 400).Value = term;
cmd.Parameters.Add("@Pattern", SqlDbType.NVarChar, 400).Value = pattern;
cmd.Parameters.Add("@SlowThresholdMs", SqlDbType.BigInt).Value = SlowThresholdMs;
await using var reader = await cmd.ExecuteReaderAsync(ct);
// 结果集 1：summary；NextResultAsync → 结果集 2：percentiles；NextResultAsync → 结果集 3：endpoints（循环读取）
```

- 需注意 EF 的 `SqlQueryRaw` 不再参与；Dapper 未引入，直接 ADO.NET（`Microsoft.Data.SqlClient` 已随 EF 引入）；
- 记录耗时日志可加 `Stopwatch`/`ApiLogs` 已有中间件，保持接口语义（`truncated`、`droppedSamples` 等字段不变）；
- 现有 `ApiPerformanceTests` 使用真实 SQL Server（`TestDatabase` 连接 `localhost`，非 SQLite），因此存储过程可直接纳入现有测试：调用 `MigrationRunner` + `StoredProcedureRunner` 后断言 summary/分位数/端点聚合与旧实现口径一致（含空窗口、搜索词、`SlowCalls` 阈值）。

### 3.4 格式校验（检测格式是否正确）

**校验规则（静态，发布前 lint 与启动时 Runner 共用同一实现）**

| # | 规则 | 说明 |
| --- | --- | --- |
| 1 | 目录/文件名 | 仅 `*.sql`，文件名匹配 `^usp_[A-Za-z0-9_]+\.sql$`；`_Order.txt` 中列出的文件必须存在 |
| 2 | 编码与换行 | UTF-8 无 BOM、LF、无制表符（统一空格缩进） |
| 3 | 头部定义 | 第一个非注释语句必须匹配 `^CREATE\s+OR\s+ALTER\s+PROCEDURE\s+\[dbo\]\.\[(usp_[A-Za-z0-9_]+)\]`，且过程名与文件名一致 |
| 4 | 单一过程 | 文件内只允许一个过程定义；禁止 `CREATE PROCEDURE`/`DROP PROCEDURE`/`DROP PROCEDURE IF EXISTS`/`GO`（避免多批/破坏幂等） |
| 5 | 基础约定 | 过程体必须包含 `SET NOCOUNT ON`；参数必须以 `@` 命名；禁止 `EXEC(`/`EXECUTE(` 动态 SQL、`xp_`/`sp_` 调用；不允许 `SELECT *`（结果集契约要显式列名） |
| 6 | 括号与引号配平 | `()`、`[]`、单引号/双引号计数（去注释与字符串后）配平 |
| 7 | 结果集契约 | 对已登记契约的过程（如 `usp_ApiPerformance_GetOverview` 期望 3 个结果集、列名集合固定），启动时用 `sp_describe_first_result_set` 校验；不通过启动失败 |

**执行位置与失败处理**

| 关卡 | 位置 | 失败行为 |
| --- | --- | --- |
| ① 发布前 lint | `deploy/deploy.sh` 打包前（本机 `dotnet run --project backend/tools/SpLint` 或复用构建产物里的校验器；不依赖数据库） | 退出码非 0，**中止发布**（不打包不上传），保护线上 |
| ② 启动静态校验 | `StoredProcedureRunner.ApplyAsync` 执行前（服务器上再验一次，防手工替换/绕过 lint） | 抛异常，启动失败，systemd 报错；健康检查失败可回退上一 release |
| ③ 编译 + 契约校验 | SQL Server 编译 `CREATE OR ALTER`；执行后 `sp_describe_first_result_set` 比对列名 | 同上（异常信息写入启动日志与 `__MigrationLogs`，含文件名/行号/原因） |

> 说明：「检测格式是否正确」建议同时覆盖「文件格式规范（1~6）」与「结果集契约（7）」，后者能直接拦住"存储过程能建但改了列名导致接口反序列化失败"这类线上事故。

### 3.5 每次 release 如何更新

| 环节 | 行为 |
| --- | --- |
| 打包 | `api.csproj` 已 `<Content Include="Migrations\**\*">`，`StoredProcedures/*.sql` 自动进入 publish 输出；deploy 增量发布按文件哈希决定是否上传 |
| 发布 | `deploy.sh` 为纯文件+重启：无单独数据库步骤，所有 DB 变更都在进程启动时执行（沿用现有 `MigrationRunner` 模式） |
| 启动 | `InitializeAsync`：`MigrationRunner`（Tables/Seeds/once）→ **`StoredProcedureRunner`（每次启动全量 `CREATE OR ALTER`）** |
| 追溯 | 每次执行写 `__MigrationLogs`（`ScriptType='StoredProcedure'`、`BatchId=releaseRef`、耗时、成功/失败），可在「设置 → API 日志/系统监控」或 SQL 查询追溯某次发布执行了哪些过程 |
| 回滚 | 回退上一 release 时，旧发布包里的旧过程脚本在启动时重新 `CREATE OR ALTER` 覆盖回旧版，与代码版本保持一致（不会出现"新过程+旧代码"） |
| 幂等 | 同一 release 重启服务多次重复执行，结果一致（无副作用） |

## 4. 收益与成本评估

| 项 | 现状 | 存储过程方案（预估） |
| --- | --- | --- |
| 数据库往返 | summary + percentile + endpoints + slowTop10 = 4 次 | 存储过程 1 次 + slowTop10 1 次 = 2 次（慢请求后续可并入） |
| 表扫描 | 3 个聚合各扫一次窗口（约 9 万行/次） | 1 次过滤落 `#Filtered`，3 个结果集复用 |
| EF 管线 | 3 次 `SqlQueryRaw` 物化 | 1 次 `DbCommand.ExecuteReader` + 手写映射 |
| 接口耗时（24h） | 实测 1.38s | 预估 0.6~0.9s（上线后以 Release 日志与 `/api/performance` 实测为准） |
| 代码集中度 | SQL 分散在 C# 字符串中（`ApiPerformanceService` 225 行） | SQL 收敛到 `StoredProcedures/*.sql`，Service 只做参数绑定与结果映射 |
| 可测试性 | C# 单测 + 真实 SQL Server 测试 | 存储过程 SQL 需在真实 SQL Server 测试（沿用 `TestDatabase` 的 `localhost` 实例），可直接对比新旧口径与耗时 |
| 运维影响 | — | 新增启动阶段 DDL 执行；失败会阻断启动（需配合发布前 lint 与回滚流程） |

## 5. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 发布期存储过程编译失败/校验失败导致启动失败 | 新版本不可用（systemd 重启循环） | 发布前 lint 先拦截；发布脚本保留回滚到上一 release 的流程；异常明确到文件+行号 |
| 数据库账号权限不足（无 CREATE PROCEDURE DDL） | 启动失败 | 现网使用 `sa`（迁移 Tables/once 已执行 DDL），权限已具备；文档中注明需要 `db_ddladmin` 以上权限 |
| 临时表 `#Filtered` 在并发下占用 tempdb | tempdb 压力 | 性能页低频；临时表行数上限约 20 万行内；必要时退化为 CTE 三次扫描（保留开关或实测后定） |
| 参数嗅探导致计划不优 | 首次参数决定缓存计划 | 过程内关键语句加 `OPTION (RECOMPILE)` 或分拆（如 `@Term=''` 时走"无 LIKE"分支）；上线前后对比 `sys.dm_exec_query_stats` |
| 存储过程逻辑不可单测 / 与 C# 逻辑漂移 | 口径偏差 | 保留现有 `ApiPerformanceTests` 对同一组数据比对旧/新实现结果；存储过程契约测试（`sp_describe_first_result_set`）纳入启动校验 |
| 结果集列改名破坏反序列化 | 接口 500 | 列为「契约」纳入第 7 条校验规则；列改名需同步更新契约并过测试 |
| 文件编码/换行不规范（BOM、CRLF） | `CREATE OR ALTER` 失败或格式检查误报 | 仓库 `.gitattributes` 统一 LF；lint 校验无 BOM/CRLF |
| SharedKit 升级干扰 | 迁移器行为变化 | 不改 SharedKit，新增独立 `StoredProcedureRunner`，与 `MigrationRunner` 解耦 |

## 6. 实施步骤（待确认后执行）

1. 新增 `backend/api/Migrations/StoredProcedures/usp_ApiPerformance_GetOverview.sql`（3.2 的存储过程，完整实现）与 `_Order.txt`；
2. 新增 `backend/api/Data/StoredProcedureRunner.cs` + 静态校验器（规则表 1~6）+ 启动契约校验（`sp_describe_first_result_set`），在 `Program.Startup.InitializeAsync` 的 `MigrationRunner` 之后调用；
3. 新增 `backend/tools/SpLint`（或以 `dotnet run --project` 复用的控制台小工具）供 `deploy.sh` 打包前执行；`deploy.sh` 增加 lint 步骤，失败中止发布；
4. 改造 `ApiPerformanceService`：删除 3 段内联 SQL，改为调用 `usp_ApiPerformance_GetOverview` 读取 3 个结果集（`SummaryRow/PercentileRow/EndpointRow` 映射保持）；
5. 测试：新增/调整 `ApiPerformanceTests`（真 SQL Server 上执行 Runner 后调存储过程，覆盖空窗口、搜索词、阈值、分页排序、与旧口径一致）；`MigrationRunnerTests` 验证 `__MigrationLogs` 记录 `StoredProcedure` 类型与幂等重跑；
6. 发布：增量部署 → 启动日志确认 3 个过程已创建/更新 → 校验 `/api/performance?range=1h|24h|7d` 响应与耗时 → Release 日志登记 → 评论四行证据（PR/部署/线上校验/Test Evidence/已删除分支）。

## 7. 待确认项

1. 是否同意按「项目内 `StoredProcedureRunner`（不改 SharedKit 公共包）+ 发布前 `deploy.sh` lint」落地？
2. 存储过程文件命名采用 `usp_<模块>_<动作>.sql`（如 `usp_ApiPerformance_GetOverview.sql`）是否可以？
3. 慢请求 Top10 是否本阶段继续用 EF 查询（建议），还是也并入存储过程结果集 4？
4. 若同意，按第 6 节实施（预计涉及 4~6 个新文件 + `ApiPerformanceService`/`Program.Startup`/`deploy.sh` 改造，一套 PR 完成）。
