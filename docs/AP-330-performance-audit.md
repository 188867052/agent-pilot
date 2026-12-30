# AP-330 全栈性能巡检与优化（前端 / 后端 / 数据库）

> 巡检时间：2026-12-30 13:10–13:40（Asia/Shanghai）；基准环境：线上 `https://117.62.207.234:8482`（生产 MSSQL + 自包含多文件发布 `20261230T050614Z`）。
> 本单 `autoExecute=false`：代码只留在分支 `AP-330` 的 PR 上，未合并、未部署；线上数据全部只读采集（`SET STATISTICS TIME/IO ON`、只读 SELECT/EXEC，生产表无写入）。

## 1. 结论摘要

| 层级 | 优化项 | 优化前 | 优化后 | 状态 |
|---|---|---|---|---|
| 数据库 + 后端 | `/api/performance` 概览存储过程冷路径（`spApiPerformance_GetOverview`）| 生产实测 2,725 ms；单次调用 1,815,668 逻辑读（RS1 363,227 / RS2 725,942 / RS3 363,230 / RS4 363,269）| 生产只读实测 RS1 45 ms（845 读）、RS2 85 ms（2,190 读），RS1+RS2 732 ms → 130 ms（**-82%**），逻辑读 1,089,169 → 3,035（**-99.7%**）；tempdb 沙箱整 SP CPU 1,776 → 1,342 ms（**-24.4%**）| 已实现（分支待评审） |
| 前端 | issue 详情页富文本编辑器（tiptap）按需加载 | 打开任意 issue 详情页即下载并初始化 `rich-text-editor` 分块 **420,248 B（gzip 133.41 kB）** | 首屏只加载 644 B 的 loader 分块（gzip 0.41 kB）；编辑器在点击评论框 / 编辑描述 / 编辑评论 / 新建编辑对话框时才加载 | 已实现（分支待评审） |

巡检同时给出未在本单实施的后续建议（§5），按收益/成本排序。

## 2. 测量环境与方法

- **数据库**：腾讯云主机同实例 SQL Server；`[system].[ApiLogs]` 共 259,605 行、24h 窗口 120,813 行（PK 330 MB，5 个非聚集索引）。
- **生产只读实测**：`sqlcmd` 连接线上库执行 `SET STATISTICS TIME ON` / `SET STATISTICS IO ON` 后调用 `EXEC [dbo].[spApiPerformance_GetOverview]`（120,813 行窗口）；优化后分支的 RS1 / RS2 查询不依赖任何新列，直接在线上库以只读 SELECT 实测。
- **沙箱基准**：把最近 24h 的 120,675 行 `ApiLogs`（含 `Path` / `RouteTemplate` / `QueryString` 等 LOB 列）复制到 `tempdb.dbo.ApiLogs330`，分别按「改造前索引 / 改造后索引」建好 5 个索引，用改造前 / 改造后的 SP 各跑 2 次，取第 2 次（预热后）的 `CPU time` / `elapsed time` / `logical reads`。
- **前端**：同一份 `main` 代码分别执行 `npm run build`（Vite 8），对比构建产物中各分块大小与 `dist/assets/IssuePage-*.js` 的静态 import 关系。

## 3. 数据库 + 后端：`/api/performance` 冷路径 2.7 s

### 3.1 问题定位

AP-318 的覆盖索引（`IX_ApiLogs_Perf_RequestedAt_Cover`）只包含 `Id / Method / DurationMs / Succeeded / StatusCode / RequestedAtUtc`，但存储过程所有 4 个结果集的谓词都是：

```sql
WHERE [RequestedAtUnixMs] >= @FromMs
  AND (@Term = N'' OR [Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
```

`Path` / `RouteTemplate` 是 `NVARCHAR(MAX)` LOB 列。参数化 `@Term` 下优化器必须生成能处理「带搜索词」的通用计划，无法忽略 `Path` / `RouteTemplate`，于是任何调用（包括面板默认的空搜索）都走「`IX_ApiLogs_RequestedAtUnixMs` 范围查找 + 逐行键查找回表」。实测：

- 每次扫描 363,227 逻辑读 ≈ 3 页/行（120,813 行 × 3），4 个结果集合计 **1,815,668 逻辑读**（约 13.8 GB）；
- 冷路径总耗时 **2,725 ms**（CPU 2,629 ms），其中 RS3 1,347 ms、RS4 636 ms、RS2 507 ms、RS1 233 ms；
- `/api/performance` 线上 24h 统计：139 次调用 avg 1,203 ms / p95 3,443 ms / max 5,930 ms（10 s 缓存只能帮到重复命中，首次打开仍要 2–3 s）。

### 3.2 改造内容

1. **`Tables/ApiLogs.sql`**：新增持久化计算列
   `[RoutePath] AS (CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400))) PERSISTED`（与 `/api/performance` 输出口径完全一致，线上最长路由 54 字符），老库走幂等 `ALTER TABLE ... ADD` 回填；两个覆盖索引 `INCLUDE` 增补 `[RoutePath]`，老库由幂等分支 `DROP INDEX + CREATE INDEX` 重建（依赖该列的索引要求 `QUOTED_IDENTIFIER ON`，SqlClient / EF Core 默认开启）。
2. **`StoredProcedures/spApiPerformance_GetOverview.sql`**：按 `@Term` 是否为空拆两个分支——
   - `@Term = N''`（性能面板默认调用）：4 个结果集只引用时间窗口与 `[RoutePath]`，**完全不引用 `Path` / `RouteTemplate` 两个 LOB 列**，走覆盖索引不回表；
   - `@Term <> N''`（带搜索）：保持原语义（`Path LIKE @Pattern OR RouteTemplate LIKE @Pattern`），搜索本身就需要匹配 LOB 列。
   - 结果集列名、顺序、分位数「第 ceil(p·n) 个样本最近秩」口径、空窗口返回 0 均不变（`StoredProcedureTests` 契约测试与 `ApiPerformanceTests` 全量通过）。
3. **回归测试** `Ap330PerformanceTests`（3 例）：`RoutePath` 为持久化计算列且两个覆盖索引都包含它；`RoutePath = COALESCE(RouteTemplate, Path)`；无搜索词与带搜索词两个分支结果集口径一致。

### 3.3 优化前后对比

**A. 生产只读实测（同库同窗口，24h 120,813 行）**

| 指标 | 优化前（`EXEC spApiPerformance_GetOverview`） | 优化后（新分支 SQL，只读 SELECT） | 变化 |
|---|---:|---:|---:|
| RS1 汇总（耗时 / 逻辑读） | 233 ms / 363,227 | 45 ms / 845 | **-80.7% / -99.8%** |
| RS2 汇总分位数（耗时 / 逻辑读） | 507 ms / 725,942 | 85 ms / 2,190 | **-83.2% / -99.7%** |
| RS3 按接口聚合 | 1,347 ms / 363,230 | 见沙箱 B（结构相同，消除键查找） | — |
| RS4 慢请求 Top10 | 636 ms / 363,269 | 见沙箱 B（结构相同，消除键查找） | — |
| RS1+RS2 合计 | 740 ms / 1,089,169 | 130 ms / 3,035 | **-82.4% / -99.7%** |

> RS3 / RS4 的输出需要 `RoutePath` 与 `QueryString`，必须先在库里建出计算列与索引才能整体实测，因此生产上只直接量了不依赖新列的 RS1 / RS2；RS3 / RS4 的收益见下述沙箱 B（同一 SQL 结构，去掉 LOB 回表）。

**B. tempdb 沙箱整 SP（24h 120,675 行，两张表各自建「改造前 / 改造后」索引）**

| 指标 | 优化前 SP | 优化后 SP | 变化 |
|---|---:|---:|---:|
| 总 CPU 时间 | 1,776 ms | 1,342 ms | **-24.4%** |
| 总耗时（预热后第 2 次） | 697 ms | 631 ms | -9.5% |
| 逻辑读合计 | 296,978 | 280,387 | -5.6% |
| 其中 ApiLogs 数据页读 | 20,288 | 3,705 | **-81.7%** |
| 其中 Worktable（结果集 3 窗口函数溢出） | 276,690 | 276,680 | 持平（见 §5 P1） |

> 沙箱是 tempdb 内存页常驻，键查找的物理代价被掩盖，所以耗时只降 9.5%；生产上键查找要读 330 MB 的聚集索引，RS1/RS2 的实测（A 表）才反映真实收益。剩余的大头是 RS3 的 `ROW_NUMBER + COUNT_BIG OVER (PARTITION BY)` 窗口溢出（CPU ~1.2 s），属独立问题，列入 §5。

## 4. 前端：富文本编辑器按需加载

**问题**：`IssuePage` 静态 import `RichTextEditor`（tiptap 全家桶），且评论输入区 `CommentComposer` 在详情页始终挂载，导致**只要打开任意 issue 详情页（查看态）就会下载并初始化 ~420 KB 编辑器**，而大多数访问只是阅读工单与评论。

**改造**：
- 新增 `components/rich-text-editor-loader.tsx`：`React.lazy(() => import("./rich-text-editor"))` + `Suspense` 占位（`aria-busy`，无布局跳动），props 与原组件一致；
- `IssuePage` / `CommentComposer` / `issue-create-dialog` / `issue-edit-dialog` / `project-settings-panel` 改为从 loader 引入；
- `CommentComposer` 默认折叠为同宽占位条（`aria-label="评论编辑器"`，文案不变），点击后才挂载富文本编辑器；已有内容（编辑中）时自动展开，不丢草稿；`Ctrl/Cmd+Enter` 提交、发布按钮位置与禁用逻辑不变。

**优化前后（同一 `main` 基线 Vite 生产构建）**

| 指标 | 优化前 | 优化后 | 变化 |
|---|---:|---:|---:|
| 打开 issue 详情页首屏必需 JS（编辑器部分） | `rich-text-editor-*.js` 420,248 B（gzip 133.41 kB），由 `IssuePage` 分块静态 import | `rich-text-editor-loader-*.js` 644 B（gzip 0.41 kB） | **-419.6 KB / gzip -133.0 kB** |
| 编辑器分块 `rich-text-editor-*.js` | 首屏同步加载 | 动态 import，点击评论框 / 编辑描述 / 编辑评论 / 新建或编辑 issue 对话框时才加载 | 从首屏关键路径移出 |
| 入口 `index-*.js` / `IssuePage-*.js` | 310.71 kB（98.28 gz）/ 34.86 kB（10.02 gz） | 310.71 kB（98.28 gz）/ 35.11 kB（10.08 gz） | 基本持平（新增 loader 逻辑 0.25 kB） |

**验证**：`npm run typecheck` 通过；`npm test` 99 个文件 403 用例全部通过（更新 3 处用例：占位条阶段无「代码块」按钮、点击后按需出现编辑器；懒加载场景放宽首帧等待；对话框测试 mock 改到 loader 路径）；`npm run build` 通过。改动涉及 UI 交互（评论区默认折叠），本单 `autoExecute=false` 未部署，合并后需按 §0.3 补线上 UI 证据。

## 5. 其他发现与后续建议（本单未实施）

| 优先级 | 发现 | 证据 | 建议 |
|---|---|---|---|
| P1 | `spApiPerformance_GetOverview` 结果集 3（按接口聚合 + 组内分位）窗口函数溢出 | 沙箱 Worktable 276k 逻辑读、CPU ~1.2 s（优化前后均如此）；改两阶段聚合（`GROUP BY` 聚合 + 仅 `ROW_NUMBER` 定位）沙箱试跑 CPU 1,223 → 645 ms | 下一单专项改造 RS3 计划，并补 `(Method, RoutePath, DurationMs)` 覆盖/排序评估 |
| P1 | `/api/performance` 10 s 缓存无并发合并，缓存过期瞬间多标签页 / 多客户端会同时穿透到 2 s+ 的 SP | `ApiPerformanceController` 每次按参数键 `GetOrCreateAsync`，无 per-key 锁 | 缓存加 per-key 合并（stale-while-revalidate / 单飞），面板轮询不放大 DB 压力 |
| P2 | `DELETE /api/logs`（历史 2 次调用 avg 5,634 ms / p95 6,060 ms） | `/api/performance` 24h 端点排行 Top1（AP-318 已改 TRUNCATE / 分批，待本单外的发布窗口复核） | AP-318 上线后复测确认 |
| P2 | `GET /api/business-metrics` 14 次 avg 182 ms / p95 258 ms | 线上端点排行 | 评估加短时缓存（与 `/api/performance` 同策略） |
| P2 | `GET /api/issues/{id}/related` 895 次 avg 90.9 ms / p95 151 ms | 线上端点排行（调用量最大的重接口） | 引入 5–10 s 短缓存或把「被引用」查询并入主查询 |
| P2 | 前端轮询不区分页面可见性：项目列表 3 s、看板/详情 5 s 轮询在后台标签页仍持续 | 前端 hooks（`useProjects` / 看板轮询） | 监听 `document.visibilityState`，隐藏时暂停或降频，直接减少服务端请求量 |
| P3 | `ApiLogs` 旧索引 `IX_ApiLogs_RequestedAtUnixMs` / `IX_ApiLogs_DurationMs` 与新覆盖索引前缀重叠 | `sys.indexes` 5 个非聚集索引 | 观察一段时间后评估下线，降低写入放大（本次不动，避免影响其它查询） |

## 6. 复现步骤

1. 数据库基线：`sqlcmd -S <host> -d agent-pilot -I -Q "SET STATISTICS TIME ON; SET STATISTICS IO ON; EXEC [dbo].[spApiPerformance_GetOverview] @FromMs=<now-24h ms>;"`
2. 沙箱：`setup.sql` 建 `tempdb.dbo.ApiLogs330`（最近 24h 行 + 改造前/后两套索引），分别 `CREATE OR ALTER` 旧/新 SP 后 `EXEC`，读 `SET STATISTICS TIME/IO ON` 输出；
3. 前端：`cd frontend && npm run build`，对比 `dist/assets/rich-text-editor-*.js` 与 `IssuePage-*.js` 的 import 关系（改造前 `IssuePage` 直接静态引用编辑器分块，改造后只引用 loader）；
4. 自动化验证：`dotnet test backend/tests/api.tests/api.tests.csproj -c Release`（334 通过）、`cd frontend && npm run typecheck && npm test`（403 通过）。

## 7. 第二轮优化（2026-12-30，管理员 2921「还有别的什么地方可以优化的」+ 后续「或者其它页面和API」）

在 §5 建议基础上，第二轮在分支 `AP-330` 追加落地以下 4 项（仍 `autoExecute=false`，不 merge、不部署）：

| 项 | 改动 | 文件 | 说明 / 预期 |
|---|---|---|---|
| P1 RS3 两阶段聚合 | 结果集 3 去掉 `COUNT_BIG(*) OVER` 计数窗口，改为先 `GROUP BY` 聚合基础指标（`Calls/FailedCalls/AverageMs/MaxMs/LastSeenUnixMs`），再对 `ROW_NUMBER` 名次行 `LEFT JOIN` 取 P50/P95/P99；无搜索词 / 带搜索词两个分支同写法 | `backend/api/Migrations/StoredProcedures/spApiPerformance_GetOverview.sql` | 分位口径不变（第 ceil(p*n) 个样本，最近秩）；拆掉计数窗口后消除 Worktable 溢出，沙箱试跑 RS3 CPU 1,223 → 645 ms（-47%） |
| P1 缓存单飞合并 | 新增进程内 `SingleFlight<TKey,TValue>`；`/api/performance` 未命中并发只放行 1 个请求查 SP，其余等待共享结果（任务不随首个调用方取消；完成后立即移出在途表，只合并不缓存） | `backend/api/Infrastructure/SingleFlight.cs`、`backend/api/Controllers/ApiPerformanceController.cs` | 缓存过期瞬间 N 个并发请求只打 1 次 SP，消除击穿；多个 key 互不阻塞 |
| P2 业务指标短缓存 | `GET /api/business-metrics` 加 15 s 读缓存（有 projectKey 用项目作用域、全局用 Projects 作用域，写操作自动失效）+ 单飞合并；入参归一化到 `Clamp(1..90)` | `backend/api/Controllers/BusinessMetricsController.cs` | 该接口 14 次调用 avg 182 ms / p95 258 ms，面板轮询命中缓存后免聚合 |
| P2 设置页轮询可见性 | MCP 设置页「活跃 Agent」5 s 轮询、「Agent 状态」5 s 轮询接入 `useActiveTab()`，页面隐藏 / 失焦暂停，恢复可见立即刷新 | `frontend/src/components/mcp-settings.tsx`、`frontend/src/components/agent-management-settings.tsx` | 后台标签页不再持续请求 `/api/agents/active`、`/api/agents` |

**对 §5 第 6 项的复核更正**：主业务页面（项目列表 3 s、看板 / 详情 5 s）自 AP-155 起已通过 `hooks/use-project-data.ts`、`AllIssuesPage`、`GlobalBacklogPage` 等接入 `useActiveTab()`（页面隐藏或失焦时 `refetchInterval=false`），原 §5 该行「不区分页面可见性」表述有误；真实遗漏是上面两处设置页轮询，本轮已补齐。§5 第 5 项 `/api/issues/{id}/related` 已有 8 s 读缓存（`IssueReadTtl`），后续建议并查「被引用」查询或提高缓存命中率。

**测试补充**（`Ap330PerformanceTests`）：
- `GetAsync_AP330_TwoPhaseAggregationKeepsNearestRankPercentiles`：N=4 样本验证两阶段写法在无搜索词 / 带搜索词两分支的 P50=200、P95=400、P99=400、Max=400、Average=250 与失败数。
- `SingleFlight_AP330_CoalescesConcurrentCallsAndReleasesKeyAfterwards`：8 个并发同 key 调用只执行 1 次工厂；完成后再次调用会重新执行（不缓存结果）；不同 key 互不影响。

**验证结果**：后端 `dotnet test ... -c Release` 全量 336 通过（新增 2 例）；`dotnet test --filter Ap330|Ap308` 6 通过；前端 `npm run typecheck` 通过、`npm test` 99 文件 403 用例通过；`npm run build` 通过。

**已单独建单跟踪的 §5 发现**（管理员要求逐项提交 perf 工单）：AP-334（P1 RS3 两阶段聚合）、AP-335（P1 /api/performance 单飞）、AP-336（P2 DELETE /api/logs 复核）、AP-337（P2 business-metrics 缓存）、AP-338（P2 related 慢查询）、AP-339（P2 前端轮询可见性）、AP-340（P3 旧索引下线评估）。

