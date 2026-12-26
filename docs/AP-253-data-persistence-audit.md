# AP-253 数据持久化排查报告：哪些数据没有保存到数据库

> 排查范围：`agent-pilot` 仓库 `backend/api`（.NET 10 + SQL Server）与 `frontend/src`（React/Vite）。
> 排查目标：找出**业务数据只存在于文件、浏览器本地存储、进程内存或代码硬编码**，没有落到数据库（或没有以数据库为唯一数据源）的点，并给出改造建议。
> 排查方式：全仓检索 `File.*` / `IMemoryCache` / `Channel` / `localStorage` / `sessionStorage` / 硬编码常量数组，并逐个核对数据是否可由数据库重建。

## 1. 结论摘要

| 级别 | 问题 | 位置 | 现状 |
| --- | --- | --- | --- |
| **高** | 工单状态（列）显示名称与启用开关只存浏览器 `localStorage` | `frontend/src/lib/status-config.ts` | 全局配置，却只在本机浏览器生效；换设备/换浏览器丢失，其他人看不到，也不入库 |
| **高** | 项目 README 内容从磁盘文件读取 | `backend/api/Services/ProjectService.cs`（`GetReadmeAsync`）、`frontend/public/readme/*.md` | README 原文来自部署包里的 `wwwroot/readme/{KEY}.md` 静态文件，不在数据库，改内容必须重新发版 |
| **中** | 顶部导航链接显示/隐藏只存 `localStorage` | `frontend/src/lib/nav-visibility.ts` | 全局导航配置只在本机生效，不入库 |
| **中** | 全局问题列表的列显示与顺序只存 `localStorage` | `frontend/src/lib/table-columns.ts` | 列配置只在本机生效，不入库 |
| **中** | API 访问日志先写进程内存队列再批量落库 | `backend/api/Services/ApiLogWriter.cs` | 队列上限 2000 条、满了丢最旧；进程崩溃/重启会丢最近 ≤250ms 未刷盘的日志 |
| **低** | 列表筛选偏好只存 `localStorage` | `pages/ListPage.tsx`、`pages/AllIssuesPage.tsx` | 属于个人浏览偏好（URL 也会带参数），不入库可接受，需明确口径 |
| **低** | 系统监控历史曲线只在进程内存 | `backend/api/Monitoring/SystemMetricsService.cs` | 最近 60 个采样点只存内存，重启即清空（监控是瞬态数据，可接受） |
| **低** | 前端仍保留一条本地兜底站点地址 | `frontend/src/lib/sites.ts`（`LOCAL_ONLY_SITES`） | 仅 Workspace（本机 `http://localhost:8000`）一条，其余站点已由 SSO 清单提供（AP-217/AP-226 的显式例外） |

**确认已入库、没有问题的数据**：项目 / 看板列 / 问题 / 评论 / 附件（二进制存 `Attachments.Content`）/ 迭代 / 成员 / 角色 / 标签类字段 / 历史记录 / Agent 与指令 / Agent 处理日志 / Release 发布日志 / 系统变量（`SystemVariables` 表）/ 自动化开关（`AutomationSettings` 表）/ 代码分支与合并配置等；迁移脚本（`Migrations/Tables|Seeds|once/*.sql`）本身也是写数据库。

## 2. 逐项说明

### 2.1 工单状态显示名与启用开关（高，仅 localStorage）

- 代码：`frontend/src/lib/status-config.ts`
  - `STORAGE_KEY = "jl:status-config"`，`getStatusConfig()` / `saveStatusConfig()` 只读写 `localStorage`，没有任何后端接口。
  - 保存内容：5 个状态类别（草稿 / 待办 / 进行中 / 已完成 / 已关闭）的**自定义显示名称**与**是否启用**（`labels` / `enabled`）。
- 影响：这是全站统一的展示配置（AP-138 / AP-222），但只存在当前浏览器；换电脑、换浏览器、清缓存后全部回到默认值，其他用户/Agent 也看不到同一份配置。同类配置「系统变量」已经入库（`SystemVariables` + `/api/system-variables`，AP-176），状态配置却没有走同一套。
- 建议（P0）：迁移到系统变量（例如 `SystemVariables` 增加 `status.labels`、`status.enabled` 两个键，或新增 `StatusConfigs` 表），新增 `GET/PUT /api/system-variables/status-config` 一类的接口（写操作走 `CacheScopes.SystemVariables` 失效缓存），前端首次加载从接口读取并写一份到 `localStorage` 仅作首屏缓存（与 `lib/system-variables.ts` 现有模式一致），旧 `jl:status-config` 数据做一次兼容读取后回写数据库。

### 2.2 项目 README 从静态文件读取（高，文件而非数据库）

- 代码：`backend/api/Services/ProjectService.cs` → `GetReadmeAsync`
  - 读取 `Path.Combine(AppContext.BaseDirectory, "wwwroot", "readme", projectKey + ".md")`，返回 `/readme/{KEY}.md` 与 Markdown 原文；前端 `ProjectReadmePage.tsx` 调 `/projects/{projectKey}/readme`。
  - 文件来源：`frontend/public/readme/AP.md`、`WS.md`、`CLOUD.md` 等（构建时复制进 `wwwroot/readme`），另有 `readme/assets`。
- 影响：README 属于项目数据，却只能随发版更新（改一段说明要重新构建发布）；多实例部署时各节点各自读本地文件，不在数据库里就没有统一版本与审计。
- 建议（P1）：给 `Projects` 增加 `ReadmeMarkdown`（或独立 `ProjectReadmes` 表：`ProjectId`、`Content`、`UpdatedAtUtc`、`UpdatedBy`），接口改为读库；提供一次性的 `once` 脚本把 `wwwroot/readme/*.md` 的现有内容导入数据库（或提供管理端「编辑 README」写接口）。图片等资产仍可走附件表/静态资源。

### 2.3 导航链接显示/隐藏（中，仅 localStorage）

- 代码：`frontend/src/lib/nav-visibility.ts`
  - `STORAGE_KEY = "jl:nav-visibility"`，控制全局顶部导航（项目 / 列表 / 仪表盘 / 状态统计 / 其他站点快捷链接）与项目内导航（看板 / 列表 / Backlog / 仪表盘 / 成员）的显示隐藏（AP-117）。
- 影响：属于站点级展示配置，却只在本机浏览器生效，与 2.1 同性质。
- 建议（P1）：与 2.1 合并为一份「界面展示配置」入库（系统变量或 `UserPreferences` 表）；若产品定位为「个人偏好」则改为按用户存数据库（`UserPreferences` 表），而不是浏览器本地。

### 2.4 全局问题列表列配置（中，仅 localStorage）

- 代码：`frontend/src/lib/table-columns.ts`
  - `COLUMN_CONFIG_KEY = "jl:global-list-columns"`，保存列顺序 `order` 与可见列 `visible`（AP-108）。
- 影响：与 2.3 同类，换设备丢失。
- 建议（P1）：按用户维度存数据库（`UserPreferences` 表：`UserId`、`Key`、`Value`），或与 2.1/2.3 的统一配置接口一起落地。

### 2.5 API 访问日志的内存队列（中，进程内存缓冲）

- 代码：`backend/api/Services/ApiLogWriter.cs`
  - `Channel.CreateBounded<ApiLog>(MaxQueueSize = 2000)`，`FullMode = DropOldest`，`PeriodicTimer` 每 250ms 批量写库（`MaxBatchSize = 100`）。
- 影响：日志最终会落库（`ApiLogs` 表），但进程被强杀/重启时队列中最多 2000 条、最近 250ms 的日志会丢失；队列满时静默丢最旧日志。属于「有损缓冲」，不是持久化数据源。
- 建议（P2）：可接受现状（访问日志是观测数据）；如需严格不丢，改为同步写或落本地文件后重放，或调大上限并在丢弃时计数告警。在文档/注释中明确该口径即可。

### 2.6 个人浏览偏好（低，仅 localStorage）

- `pages/ListPage.tsx`：`jl:list-filters:{projectKey}`，保存列表页筛选/排序/分页参数（AP-103）。
- `pages/AllIssuesPage.tsx`：`jl:global-list-filters`，保存全局列表筛选参数。
- 影响：纯个人浏览偏好，URL 同时携带参数，丢了对功能无影响；当前按浏览器保存，不入库。
- 建议（P2）：保持现状（明确为「本机浏览偏好」），或统一并入按用户的 `UserPreferences`。

### 2.7 系统监控历史（低，进程内存）

- 代码：`backend/api/Monitoring/SystemMetricsService.cs`
  - `MaxSamples = 60`，`_history` 列表仅存最近 60 个采样点（约 2 分钟），重启后清空；每次采样从 `/proc/stat`、`/proc/meminfo`、`/proc/net/dev`、`/proc/self/mounts` 等读取主机实时数据。
- 影响：监控是瞬态观测数据，历史曲线只用于页面实时展示，不入库属合理设计。
- 建议：保持现状；若以后需要历史趋势，再落时序表。

### 2.8 其他核对项（无问题 / 显式例外）

| 数据 | 存储位置 | 结论 |
| --- | --- | --- |
| 登录 token / 邮箱 | `localStorage`（`frontend/src/api.ts`） | 凭据，本就应只在客户端；服务端以 JWT + 数据库用户校验为准，无问题 |
| `jl:system-variables` | `localStorage`（`frontend/src/lib/system-variables.ts`） | 仅首屏缓存，真实来源是数据库 `SystemVariables` 表（登录后刷新），无问题 |
| `jl:project-keys` | `localStorage`（`frontend/src/lib/project-keys.ts`） | 仅缓存 `/api/projects` 的项目标识，真实来源数据库，无问题 |
| `jl:login-next` | `sessionStorage`（`App.tsx`、`require-auth.tsx`） | 登录跳转临时值，无问题 |
| 读缓存（项目 / 看板 / 列表 / 仪表盘 / 日志 / 系统变量） | Redis，未配置时进程内存（`SharedKit.AspNetCore.Caching.RedisAppCache`） | 只是缓存，写操作按作用域版本号失效，真实来源是数据库，无问题 |
| SSO 站点清单 | `IMemoryCache`（`SsoSiteDirectory`），来源 SSO `/api/sso/config` | 源头是 SSO 服务的数据库，本站只缓存；`sites.ts` 仅保留 Workspace 本机地址兜底（AP-217 显式例外），无问题 |
| SSO 会话校验结果 | `IMemoryCache`（`SsoSessionValidator`，默认 5s） | 仅短缓存，无问题 |
| 附件 | 数据库 `Attachments.Content`（varbinary） | 已入库，无问题 |
| 系统变量 / 自动化开关 / Release 日志 / Agent 处理日志 / Agent 指令 | SQL Server 对应表 | 已入库，无问题 |

## 3. 建议的处理顺序

1. **P0（先做）**：状态显示名与启用开关入库（2.1），并统一承接导航可见性（2.3）与列表列配置（2.4）→ 新增站点级界面配置接口（系统变量或独立表），前端 `localStorage` 降级为首屏缓存。
2. **P1**：项目 README 入库（2.2），`once` 脚本导入现有 `frontend/public/readme/*.md`，接口改为读库。
3. **P2**：明确个人偏好与瞬态观测数据的口径（2.5 / 2.6 / 2.7），可保持本地存储/内存，仅在文档与设置页说明「仅本机生效」。

## 4. 复核用检索命令

```bash
# 后端：文件读写（排除迁移脚本与 schema 对齐）
grep -rn "File\.\(Read\|Write\|Exists\)\|Directory\.GetFiles" backend/api --include=*.cs | grep -v "Migrations\|SchemaSynchronizer"
# 后端：内存队列 / 内存缓存
grep -rn "Channel<\|IMemoryCache\|MemoryCache" backend/api --include=*.cs
# 前端：浏览器本地存储
grep -rn "localStorage\.\(get\|set\)Item\|sessionStorage\.\(get\|set\)Item" frontend/src --include=*.ts --include=*.tsx | grep -v "\.test\."
```
