# AP-317 EF Core 性能热点排查与 VIEW 改造

## 排查范围与结论

逐项盘点 `backend/api/Services` 下 31 个服务及 `Controllers` 的 EF Core 查询，重点检查：相关子查询、循环查询（N+1）、过度 `Include`、投影内导航属性触发的列关联、以及高频轮询接口的 SQL 复杂度。

| 热点 | 位置 | 原问题 | 改造 |
| --- | --- | --- | --- |
| 首页项目卡片统计 | `ProjectService.ListAsync` | 每个可见项目生成 9 个相关子查询（`Issues.Count` × 8 + `ProjectMembers.Count`），每个状态计数都带 `BoardColumns` 关联；前端 `useProjects` 默认每 3s 轮询一次，开销随项目数与工单数放大 | 新建视图 `dbo.vwProjectIssueStats`，一次扫描按项目聚合全部状态计数与成员数；EF 改为 `ToView` 只读投影 + 一次 `WHERE ProjectId IN (...)` |
| 仪表盘统计 | `DashboardService.GetAsync` | `Select` 中引用 `issue.Column.Category`，EF 在投影中生成列类别关联；尽管已有 AP-309 单次遍历聚合，SQL 层仍重复关联 | 新建视图 `dbo.vwIssueDashboardFacts`（预连接 `BoardColumns.Category`），直接投影视图事实行，保留单次遍历聚合 |
| 迭代统计 | `SprintService.LoadStatsAsync` | `GroupBy(SprintId)` 中多次引用 `issue.Column.Category` 计算完成数/完成点数 | 复用 `dbo.vwIssueDashboardFacts`，按 `SprintId` 分组直接聚合 |

## 视图文件与执行机制（参考存储过程实现）

按管理员要求在 `Migrations/Views/` 目录放置 `vw` 前缀视图脚本，`_Order.txt` 控制执行顺序，与 `StoredProcedures` 保持一致的发布形态：

- `Migrations/Views/vwProjectIssueStats.sql` → `[dbo].[vwProjectIssueStats]`（`ProjectId` + 9 个计数列，每个项目一行，含无工单项目；`OpenIssueCount` = 非 `PendingReview`/`Closed` 工单数，与工作流口径一致）。
- `Migrations/Views/vwIssueDashboardFacts.sql` → `[dbo].[vwIssueDashboardFacts]`（`IssueId` / `ProjectId` / `ColumnId` / `ColumnCategory` / `Type` / `Priority` / `AssigneeId` / `SprintId` / `StoryPoints` / `CreatedAtUtc`，`StoryPoints` 空值归一为 0）。
- `SharedKit 1.3.0` 的 `SharedKit.Data.ViewRunner` / `ViewValidator`（`188867052/share-kit` PR #11）：启动时全量 `CREATE OR ALTER VIEW`（天然幂等），执行记录写入 `__MigrationLogs`（`ScriptType='View'`、`Name='Views/<文件名>'`、`BatchId=releaseRef`），失败阻止启动；`ValidateDirectory` 校验 `vw` 命名、UTF-8 无 BOM + LF、禁止 `GO` / `DROP VIEW` / `SELECT *`、首个语句 `CREATE OR ALTER VIEW [dbo].[vw...] AS`。
- `Program.Startup.InitializeAsync` 在 `MigrationRunner` 与 `StoredProcedureRunner` 之后调用 `ViewRunner.ApplyAsync`。
- `backend/tools/ViewLint` + `deploy/deploy.sh` 发布前静态 lint，与启动时共用 `SharedKit.Data.ViewValidator`，失败即中止发布。
- EF 侧用 `HasNoKey().ToView("vw...", "dbo")` 映射为只读实体，不写库。

## 口径与验证

- `Ap317ViewPerformanceTests` 新增 2 组用例：空项目视图返回全 0 行；7 种状态各插一条工单后 `ProjectService.ListAsync` 与各状态计数逐项一致；`vwIssueDashboardFacts` 查询 SQL 仅访问视图、无相关子查询，`DashboardService` 总数/完成数与直查 `Issues` 一致；并校验 `ViewRunner.ValidateDirectory` 的目录规则。
- `dotnet test` 全量通过；`ViewLint` / `SpLint` 通过；只读视图不改变任何写入路径与缓存失效逻辑（AP-224 缓存版本仍由 `SaveChangesAsync` 维护，视图实时反映基表最新数据）。

## 保留项（非本轮改造）

- `StaleIssueAutomationService` 每分钟检查一次，仅扫描 `InProgress` 且超时的少量工单，已用 `Include(Column)` 与批量字典，无高频 N+1。
- `IssueService` 详情/评论/附件等查询已按 `IssueLoad` 分级（AP-315）并带读缓存，不适合用预聚合视图替代。
