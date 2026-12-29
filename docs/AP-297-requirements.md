# Agent Pilot 需求文档（方案设计 · 功能模块 · MCP 外部接入）

> 文档编号：AP-297　|　版本：v1.0（2026-12-29）　|　适用仓库：`188867052/agent-pilot`（main）　|　线上站点：<https://117.62.207.234:8482>
>
> 本文档同时录入 Folio 文档库（<http://117.62.207.234:8085>）与仓库 `docs/`，后续随功能迭代同步更新。

## 目录

1. [文档说明](#1-文档说明)
2. [项目概述](#2-项目概述)
3. [总体方案设计](#3-总体方案设计)
4. [核心概念与业务规则](#4-核心概念与业务规则)
5. [功能模块说明](#5-功能模块说明)
6. [接口通用规范](#6-接口通用规范)
7. [MCP 对外接入指南](#7-mcp-对外接入指南)
8. [非功能性需求](#8-非功能性需求)
9. [部署与发布](#9-部署与发布)
10. [附录](#10-附录)

---

## 1. 文档说明

| 项 | 内容 |
| --- | --- |
| 目的 | 沉淀 Agent Pilot 整体方案设计、各功能模块说明与对外 MCP 接入规范，供团队新成员、外部 Agent 集成方与运维查阅 |
| 读者 | 项目管理者、前端/后端开发、运维、接入本平台 MCP 的外部 Agent 开发者 |
| 范围 | 需求系统（项目 / 看板 / 列表 / 迭代 / 仪表盘 / 评论附件 / 全局视图 / 设置）与内置 MCP Server |
| 维护 | 新增页面、接口或 MCP 工具时同步更新本文档对应章节；关联 AP-211（Agent 管理调研）、AP-213（防抢单）、AP-249（增量发布）、AP-253（数据落库）、AP-283（待回复状态）、AP-296（优化调研） |

## 2. 项目概述

### 2.1 定位与目标

Agent Pilot 是一套面向「人 + AI Agent 协作」的轻量级项目与问题追踪（Issue Tracking）平台：

- **类 Jira 的日常研发管理**：多项目、看板拖拽、列表/Backlog、迭代（Sprint）、仪表盘、评论/附件/字段变更历史；
- **Agent 原生**：内置 MCP（Model Context Protocol）服务端，外部 Agent（如 Work Buddy、千问 Go、云端 Agent）可像人一样读取项目、领取并推进工单、写评论与上报处理日志；
- **统一入口**：接入统一 SSO，右上角站点下拉可跳转关联站点（如 Folio 文档），一个账号跨站点使用；
- **可运维**：内置 API 日志、API 性能（P50/P95/P99）、Release 日志、Agent 处理日志、系统监控（CPU/内存/网络/磁盘/数据库）与增量发布脚本。

### 2.2 用户角色

| 角色 | 说明 | 典型权限 |
| --- | --- | --- |
| Admin（管理员） | 项目负责人 / 系统管理员 | 项目全部操作：成员管理、迭代、issue 增删改移、评论、附件、系统设置（全局配置、服务管理等） |
| Member（成员） | 研发 / 协作人员 | 查看项目、创建与编辑 issue、移动状态列、评论、附件、管理迭代 |
| Viewer（只读） | 观察者 / 外部协作者 | 只读查看项目、看板、issue 与评论；写入类接口返回 403 |
| Agent（以令牌对应的用户身份运行） | 通过 MCP 接入的自动化智能体 | 权限与 token 所属用户完全一致；通常使用 `agent@sso.com` 账号，平台在设置页「Agent 状态」以 Agent 名称区分 |

### 2.3 核心业务闭环

```text
需求录入（草稿/待办） → 人工排期（迭代/优先级/负责人）
        ↓
Agent 通过 MCP 领取「待办」工单（原子条件移动，置「进行中」）
        ↓
代码 / 文档 / 部署 + 评论回填（PR、部署、线上校验、Test Evidence）
        ↓
「待发布」→ 部署 → 线上校验 → 「待验收」→ 人工验收「已关闭」
        ↓（需人工确认时）「待回复」等待评论答复后回到「进行中」
```

## 3. 总体方案设计

### 3.1 技术架构

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 前端 | React 19 + TypeScript + Vite 8 + TanStack Query | 单页应用，`frontend/src`；路由由 react-router 管理；富文本编辑器 TipTap；Excel 导出按需动态加载 `xlsx-js-style`；测试 Vitest + Testing Library（87 文件 364 用例） |
| 后端 | .NET 10 / ASP.NET Core / EF Core | `backend/api`，102 个源文件约 1.2 万行；Minimal Hosting + 控制器；Swagger；限流、JWT、CORS、响应压缩、条件请求；xUnit 240 用例 |
| 数据库 | SQL Server（MSSQL） | 通过 EF Core 访问；`SchemaSynchronizer` / `MigrationRunner` 启动时保证表结构；附件二进制存 `VARBINARY(MAX)`；28 个索引 |
| 缓存 | Redis（`IAppCache` / `RedisAppCache`） | 读缓存作用域：`projects`、`sysvars`、`logs`、`proj:<KEY>`；本地内存缓存存接口限流计数 |
| 认证 | 平台 JWT + 统一 SSO | 平台签发 JWT（8 小时，HS256，密钥 ≥32 字节）；SSO 单点登录（站点目录 `sso/sites`） |
| MCP | 自研 Streamable HTTP MCP Server | `POST /api/mcp`，JSON-RPC 2.0，23 个工具，详见第 7 节 |
| 部署 | Linux systemd + `deploy/deploy.sh` | 文件级增量发布 + 硬链接复用未变文件；健康检查 `/api/health`；站点前置反向代理承载 HTTPS |

### 3.2 逻辑架构

```text
┌───────────────────────── 浏览器（React SPA） ─────────────────────────┐
│  全局视图（所有项目 issue / 全局看板 / 全局 Backlog / 全局仪表盘）      │
│  项目视图（看板 / 列表 / Backlog / 仪表盘 / 迭代 / 设置 / README）      │
│  详情页（编辑·自动保存 / 关联工单 / 评论 / 附件 / 历史）                │
│  全局设置（显示 / 状态 / 项目 / 导航 / API 日志·性能 / 系统监控 /       │
│           服务管理 / Release 日志 / Agent 处理日志 / MCP 说明）         │
└───────────────┬───────────────────────────────┬──────────────────────┘
                │ REST /api/*（JWT）             │ 同源静态资源
┌───────────────▼───────────────────────────────▼──────────────────────┐
│                     ASP.NET Core（Program.Pipeline）                   │
│ RequestLogging（链路 ID/脱敏/耗时/字节）→ Swagger → 响应压缩 → CORS    │
│ → StaticFiles/SPA 回退 → 认证 → 授权 → 限流 → 统一异常 → 控制器        │
│  IssueService / CommentService / BoardService / SprintService /        │
│  DashboardService / ProjectService / RelatedIssueService /             │
│  WorkflowService / AgentManagementService / ReleaseLogService /        │
│  AgentActivityLogService / ApiLogService / ApiPerformanceService /     │
│  SystemMetricsService / StaleIssueAutomation(Worker) / UiSettings /    │
│  SystemVariableService / SsoClient+SsoSessionValidator /               │
│  McpService（MCP 工具层） / WorkBuddyOpenPlatformService               │
└───────┬─────────────────────┬──────────────────────┬─────────────────┘
        │ EF Core             │ Redis（IAppCache）    │ HttpClient（外部）
┌───────▼─────────┐   ┌───────▼─────────┐   ┌────────▼─────────────────┐
│  SQL Server     │   │  Redis          │   │ 统一 SSO / Folio /        │
│  Issues/Comments│   └─────────────────┘   │ WorkBuddy Open Platform   │
│  Attachments…   │                         └──────────────────────────┘
└─────────────────┘
```

### 3.3 部署拓扑（生产环境）

| 组件 | 地址 / 位置 | 说明 |
| --- | --- | --- |
| Agent Pilot 站 | <https://117.62.207.234:8482> | 前端静态资源与 REST/MCP 同源；健康检查 `GET /api/health` 返回 `{"status":"ok"}` |
| 统一 SSO | <https://117.62.207.234:8483> | 登录换 token；站点目录接口提供各站点入口 |
| Folio 文档站 | <http://117.62.207.234:8085>（HTTPS 8485） | 个人文档与知识管理平台（FastAPI），需求文档所在站点；同样接入 SSO |
| 应用服务器 | `/opt/agent-pilot/current`（systemd `agent-pilot.service`） | 每次发布生成 `releases/<releaseId>`，`current` 指向当前版本；保留上一版本用于回退；监听内部 HTTP 端口由反代暴露 8482/8483 |

### 3.4 数据模型概要

| 表 / 实体 | 关键字段 | 说明 |
| --- | --- | --- |
| Users | Id, Email(唯一), DisplayName, PasswordHash, IsAdmin | 本地账号与 SSO 映射账号（如 `agent@sso.com`） |
| Projects | Id, Key(唯一), Name, Description, NextIssueNumber | 项目 |
| ProjectMembers | ProjectId, UserId, Role(Admin/Member/Viewer) | 成员与角色 |
| BoardColumns | Id, ProjectId, Name, Category, SortOrder, WipLimit | 工作流列（默认 7 列：草稿/待办/进行中/待回复/待发布/待验收/已关闭） |
| Issues | Id, ProjectId, Number, Key, Title, Description, Type, Priority, ColumnId, SprintId, AssigneeId, StoryPoints, DueDate, Rank, AutoExecute, CreatedAt/UpdatedAt/CompletedAt | 工单；`Key = 项目Key-Number`；`(ProjectId, Number)` 唯一；`(ColumnId, Rank)` 支持看板拖拽排序 |
| Comments | Id, IssueId, AuthorId, Body(HTML), CreatedAt/UpdatedAt | 评论，按时间升序返回 |
| Attachments | Id, IssueId, UploaderId, FileName, ContentType, SizeBytes, Content(VARBINARY), CreatedAt | 附件二进制入库，下载走 `/api/attachments/{id}/download` |
| IssueHistories | Id, IssueId, Field, OldValue, NewValue, ActorId, CreatedAt | 字段变更历史（分页查看） |
| IssueLinks | IssueId, RelatedIssueId, LinkType | 关联工单（双向） |
| Sprints | Id, ProjectId, Name, State(Future/Active/Completed), Start/End | 迭代 |
| UiSettings | Key, Value(JSON), Scope | 全站界面配置（`status-config`、`board-columns`、`nav-visibility`、`list-filters`、`table-columns` 等），Global 共享 |
| Agents / AgentHeartbeats / AgentCommands / AgentActivityLogs | 名称、类型、状态、当前工单/任务、心跳时间；指令与确认结果；处理日志 | Agent 状态页、指令下发、处理日志 |
| ApiLogs | 时间、方法、路径、路由模板、Query、状态码、耗时、响应字节、成功标记、McpMethod/McpTool、CallerIdentity、RequestBody/ResponseBody(≤64K) | API 日志与性能统计的数据源 |
| ReleaseLogs / AutomationSettings / AutomationRunLogs | 发布记录（项目、releaseId、包大小、起止时间、不可用毫秒）；自动任务配置与执行日志 | 发布与自动化审计 |
| SystemMetrics | 采样时间、CPU/内存/网络/磁盘/DB 指标 | 系统监控曲线（2 秒采样） |
| SystemVariables / LocalTasks | 键值与本地任务 | 通用键值、WorkBuddy 本地任务队列 |

## 4. 核心概念与业务规则

### 4.1 工作流状态（7 状态）

| category（接口值） | 默认列名 | 默认中文名 | 语义 |
| --- | --- | --- | --- |
| Draft | Draft | 草稿 | 尚未确认是否要做 |
| Todo | Todo（旧名 To Do） | 待办 | 已确认，等待领取/排期 |
| InProgress | In Progress | 进行中 | 正在处理（人或 Agent） |
| WaitingReply | Waiting Reply | 待回复 | Agent 等待人工答复/补充信息/方案确认（AP-283），不参与超期自动回退 |
| PendingRelease | Pending Release | 待发布 | 已合并代码/文档，等待部署 |
| PendingReview | Pending Verification（兼容 Pending Review/Done） | 待验收 | 已上线，等待人工验收 |
| Closed | Closed | 已关闭 | 验收完成 |

规则：

- `category` 是逻辑状态，不受列改名影响；列名可自定义，显示名可在「设置 → 状态设置」统一改名（`status-config.labels`，随 `ui-settings` 落库全局共享）。
- 详情页状态下拉始终展示项目全部状态（AP-294）；看板列显隐由独立的 `board-columns`（`{"hidden":["PendingReview", ...]}`，至少保留 1 列）控制，不再复用 `status-config.enabled`（AP-284/AP-296 修正）。
- **自动回退**：后台服务每分钟检查，`In Progress` 且超过阈值（默认 3 小时，可配 1~720，可在「服务管理」开关）未更新的工单自动刷回 `Todo` 并写入自动化日志；`WaitingReply` 不参与。

### 4.2 Issue 字段与常量

| 字段 | 取值 |
| --- | --- |
| type | Task / Bug / Story / Epic / SubTask |
| priority | Lowest / Low / Medium / High / Highest（界面中文：最低/低/中/高/最高） |
| storyPoints | 整数，可空 |
| dueDate | 日期 YYYY-MM-DD，可空；待发布/待验收/已关闭不计逾期 |
| autoExecute | 布尔，默认 true；为 false 时 Agent 只允许建分支/提 PR，不可合并与部署（见工作流规范） |
| rank | 列内排序（拖拽/移动维护） |

### 4.3 Agent 协作规则

- Agent 通过 MCP 的 `move_issue`（带 `expectedFromColumnId` 条件移动）领取「待办」工单，避免多 Agent 抢单（AP-213/AP-244）；
- 处理中每 5 分钟调用 `heartbeat` 上报 `status / currentIssueKey / currentTask`，平台据此展示在线/工作中/空闲/离线与已处理时长，并可用 `check_agent_heartbeat` 检测超时；
- 需要人工确认时移至 `Waiting Reply` 并在评论首行以 `[需要回复]` 说明问题；
- 处理完成按顺序落库：提交代码 → PR 合并（删除分支）→ 置 `待发布` → 部署 → `/api/health` ok → 线上校验 → 追加评论（PR/部署/线上校验/Test Evidence/已删除分支）→ 置 `待验收` → `report_agent_activity` 登记处理日志。

### 4.4 全站 UI 配置（`/api/ui-settings`，Global 共享落库）

| key | 作用 |
| --- | --- |
| `status-config` | 状态显示名、启用开关（兼容旧版）、顶部状态统计显示项（`statsEnabled`）、是否隐藏 0（`statsHideZero`） |
| `board-columns` | 看板列显隐 `{"hidden":[...]}`（与设置页「状态设置」启用开关共用） |
| `nav-visibility` | 各菜单/页签/入口的显示隐藏 |
| `list-filters` / `table-columns` | 列表默认筛选与表格列配置 |

## 5. 功能模块说明

> 约定：所有接口均以 `/api` 为前缀，需 `Authorization: Bearer <token>`（除 `/api/health`、登录、SSO 回调）；权限列 `R` 表示 Viewer 及以上可读，`W` 表示 Member 及以上可写，`A` 表示项目 Admin。

### 5.1 项目与成员管理

- **功能**：项目列表卡片（进度/统计/角色）、新建/编辑项目（Key 可改名）、项目成员增删与角色调整、项目默认工作流列管理、README 查看。
- **页面**：`/`（项目列表）、`/settings?tab=project`（项目设置）、项目内「设置 → 成员/列」。
- **接口**：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/projects` | R | 当前用户可见项目列表（含角色、统计；支持条件请求 304） |
| POST | `/api/projects` | 登录 | 新建项目（初始化默认 7 列） |
| GET | `/api/projects/{projectKey}` | R | 项目详情（含列、成员、我的角色） |
| PUT | `/api/projects/{projectKey}` | A | 更新项目名称/描述/Key 等 |
| DELETE | `/api/projects/{projectKey}` | A | 删除项目 |
| GET/POST/DELETE | `/api/projects/{projectKey}/members` | A | 成员列表 / 添加 / 移除 |
| PUT | `/api/projects/{projectKey}/members/{userId}` | A | 修改成员角色 |
| POST | `/api/projects/{projectKey}/columns`、PUT/DELETE `/api/projects/{projectKey}/columns/{id}` | A | 工作流列维护 |

### 5.2 看板（Board）

- **功能**：按状态列展示卡片，列内拖拽排序与跨列移动；列头 WIP 限制；每列分页/加载更多；右上角「状态卡片显示设置」控制列显隐（保存到数据库 `board-columns`）；筛选（我的/迭代/优先级/类型/搜索）。
- **页面**：`/AP/board`（项目看板）、`/board`（全局看板，跨项目只读聚合）。
- **接口**：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/projects/{projectKey}/board` | R | 看板数据（列 + 卡片、筛选、分页） |
| POST | `/api/issues/{issueId}/move` | W | 移动工单：目标列、列内位置（beforeIssueId）、可选期望列 CAS |
| GET/PUT | `/api/projects/{projectKey}/columns/{id}/wip` | A | 列 WIP 限制 |

### 5.3 列表与 Backlog

- **功能**：表格视图（可配置列、列头排序、分页、批量操作、导出 Excel）；Backlog 视图（未进迭代工单，支持拖拽排序与批量加入迭代）；筛选条件持久化。
- **页面**：`/AP/list`、`/AP/backlog`。
- **接口**：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/projects/{projectKey}/issues` | R | 列表查询：`search/type/priority/columnId/sprintId/assigneeId/unassigned/backlog/sort/page/pageSize` |
| POST | `/api/projects/{projectKey}/issues` | W | 新建工单（默认进入项目默认列） |
| GET | `/api/projects/{projectKey}/backlog` | R | Backlog 列表（未进迭代、按 rank 排序） |

### 5.4 工单详情

- **功能**：标题/描述（TipTap 富文本，支持贴图/附件）、字段自动保存（服务端快照刷新时保留未落库草稿，AP-174）、状态下拉（全部状态）、负责人/优先级/类型/迭代/故事点/截止日期、关联工单（双向）、变更历史（分页）、评论（纯文本/Markdown 风格加粗与行内代码、HTML 白名单富文本、图片预览、编辑/删除）、附件上传与下载（图片内嵌预览）、一键关闭（待验收快捷按钮）。
- **页面**：`/issues/{issueKey}`（兼容旧链接重定向）。
- **接口**：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/issues/{issueKey}` 或 `/api/issues/{issueId}` | R | 详情（含描述、列、评论、附件、关联、变更历史入口） |
| PUT/PATCH | `/api/issues/{issueId}` | W | 更新字段（标题、描述、类型、优先级、列、迭代、负责人、故事点、截止日期、autoExecute；`null` 清空可空字段） |
| DELETE | `/api/issues/{issueId}` | W/A | 删除工单 |
| POST | `/api/issues/{issueId}/move` | W | 移动状态列（支持 `expectedFromColumnId` 条件移动） |
| GET | `/api/issues/{issueId}/history` | R | 字段变更历史（分页，默认 20，最大 100） |
| GET/POST/DELETE | `/api/issues/{issueId}/related` | R/W | 关联工单查询/新增/移除 |
| GET/POST | `/api/issues/{issueId}/comments` | R/W | 评论列表（时间升序）/ 新增（≤4000 字符） |
| PUT/DELETE | `/api/issues/{issueId}/comments/{commentId}` | 作者/管理员 | 编辑 / 删除评论 |
| POST | `/api/issues/{issueId}/attachments` | W | 上传附件（multipart `file`） |
| GET | `/api/attachments/{attachmentId}/download` | R（支持 `?token=`） | 下载/预览附件（附件随评论/描述渲染） |
| DELETE | `/api/attachments/{attachmentId}` | 上传者/管理员 | 删除附件 |

### 5.5 全局视图（跨项目）

| 页面 | 路径 | 功能 |
| --- | --- | --- |
| 所有项目的 issue | `/issues` | 跨项目筛选（项目/类型/优先级/状态/负责人/创建时间范围/搜索）、排序、分页、导出 Excel |
| 全局看板 | `/board` | 按状态列聚合所有项目卡片，列显隐受 `board-columns` 控制 |
| 全局 Backlog | `/backlog` | 各项目未进迭代工单 |
| 全局仪表盘 | `/dashboard` | 跨项目统计与趋势 |

接口：`GET /api/issues`（跨项目列表，参数同上）、`GET /api/dashboard/global`、`GET /api/board/global`（或对应全局聚合接口）。

### 5.6 迭代（Sprint）

- **功能**：迭代列表与状态（待开始/进行中/已结束）、起止日期、启动/完成迭代、完成度统计；工单移入/移出迭代。
- **接口**：`GET/POST /api/projects/{projectKey}/sprints`、`PUT/DELETE /api/projects/{projectKey}/sprints/{id}`、`POST /api/projects/{projectKey}/sprints/{id}/start|complete`。

### 5.7 仪表盘

- **功能**：按状态/类型/优先级/负责人分布，迭代进度，创建/完成趋势，逾期统计。
- **接口**：`GET /api/projects/{projectKey}/dashboard`、`GET /api/dashboard/global`。

### 5.8 Agent 管理（Agent 状态 / 指令 / 处理日志）

- **功能**：
  - 「Agent 状态」页：7 列表格（Agent / 类型 / 状态 / 当前工单（可点击跳转）/ 当前任务 / 已处理时长 / 最后心跳），实时刷新（1 秒计时）；
  - 心跳检测：每 5 分钟应上报一次，`check_agent_heartbeat` 返回最后心跳、超时秒数与下次应上报时间；
  - 指令：页面下发「开始工作/结束工作/发送指令」→ Agent 通过 `list_agent_commands` 拉取并 `ack_agent_command` 确认；
  - 「Agent 处理日志」：每次任务结束登记项目、Agent、起止时间、关联工单、处理说明，可搜索排序分页。
- **接口**：`GET /api/agents`、`GET /api/agents/heartbeats`、`POST /api/agents/commands`、`GET /api/agent-activities`、`POST /api/agent-activities`（以及对应 MCP 工具，见第 7 节）。

### 5.9 全局设置

| 页签 | 路径 / 入口 | 功能 |
| --- | --- | --- |
| 显示设置 | `/settings?tab=display` | 各菜单、页签、入口、统计栏显示隐藏（`nav-visibility` 等） |
| 状态设置 | `/settings?tab=status` | 7 个状态的显示名、启用开关（即看板列显隐，落库 `board-columns`）、顶部状态统计显示项、隐藏 0 |
| 项目设置 | `/settings?tab=project` | 在设置页内维护项目列表/默认项 |
| 导航与页面 | `/settings?tab=nav` | 导航菜单配置 |
| API 日志 | `/settings?tab=api-logs` | 请求日志检索（时间范围/结果/方法/MCP 工具/调用者/关键词）、详情（含 MCP 请求响应体）、按时间清理 |
| API 性能 | `/settings?tab=performance` | 24h/7d/30d 汇总（调用量、失败、平均/P50/P95/P99/最大、慢调用数）、按接口统计排序分页、慢请求 Top10 |
| 系统监控 | `/settings?tab=system` | 2 秒采样的 CPU/内存/网络/磁盘/数据库指标 |
| 服务管理 | `/settings?tab=service` | 自动回退任务（开关、阈值小时、最近执行日志、手动触发）、其他后台服务状态 |
| Release 日志 | `/settings?tab=releases` | 发布记录（项目、releaseId、包大小、起止时间、不可用耗时），搜索排序分页 |
| Agent 处理日志 | `/settings?tab=agent-activities` | Agent 处理记录 |
| Agent 状态 | `/settings?tab=agents` | 见 5.8 |
| 系统变量 | `/settings?tab=variables` | 键值变量维护 |
| MCP | `/settings?tab=mcp` | MCP 接入说明、工具清单、当前活跃 Agent 调用情况 |

### 5.10 其它

- **SSO 与站点切换**：`/api/auth/sso/sites` 返回可切换站点（当前仅「文档」= Folio）；右上角用户名徽标显示当前登录用户显示名；`/api/auth/login`、`/api/auth/logout`、`/api/auth/me`。
- **README**：项目导航栏 README 按钮读取该项目 GitHub 仓库 `README.md` 并以 Markdown 渲染。
- **WorkBuddy 集成**：`/api/workbuddy/*` 提供本地任务下发、认领（`local-tasks/claim`）、结果回填与配置接口，供 WorkBuddy 桌面端桥接（`/api/workbuddy/send` 为同步长请求，见 AP-296 优化建议）。
- **健康检查**：`GET /api/health` → `{"status":"ok"}`（匿名）。

## 6. 接口通用规范

### 6.1 认证

- 登录：`POST /api/auth/login`（`email/password`）→ 返回 JWT `accessToken`；生产统一经 SSO：`POST https://117.62.207.234:8483/api/auth/login`（`email/password/clientId/redirectUri`）→ 返回 `redirectUrl`（含 ticket）→ 访问 `redirectUri` 完成换票，得到 `accessToken`（平台）或 `folio_token` Cookie（Folio）。
- 携带：`Authorization: Bearer <accessToken>`；附件下载在 `<img>` 场景支持 `?token=<accessToken>`。
- 有效期：8 小时；服务端 `ClockSkew` 30 秒；未认证返回 401，无权限返回 403。
- 登录限流：按 TCP 对端 IP，默认每分钟配额（`AgentPilot:LoginPermitPerMinute`），超限 429 `{"message":"请求过于频繁，请稍后再试。"}`。

### 6.2 响应与错误

- 成功：JSON（`200/201`）或 `204`；日期为 ISO 8601 UTC。
- 业务/校验错误：HTTP 4xx/5xx + `{"message":"..."}`（由 `UseDomainExceptions` 统一映射：404 不存在、403 无权限、400 参数错误、409 冲突）。
- 条件请求：支持 `ETag` / `If-None-Match`，未变更返回 304（如项目列表）。
- 链路追踪：响应头 `X-Correlation-Id`（透传或生成），日志与报错可据此检索。

### 6.3 分页、排序、筛选

- 通用参数：`page`（从 1 开始）、`pageSize`（列表默认 20/50，最大 100~200，以各接口为准）、`search`、`sortBy`、`sortDir`（asc/desc）；
- 分页响应：`{ items, total, page, pageSize, totalPages }`；性能页额外有 `summary`、`slowRequests`、`truncated`。

### 6.4 MCP 端点

- `POST /api/mcp`（单请求 ≤1MB），`GET`/`DELETE` 返回 405；详见第 7 节。

## 7. MCP 对外接入指南

### 7.1 服务发现

| 项 | 值 |
| --- | --- |
| 服务名 | Agent Pilot MCP（`serverInfo.name = agent-pilot`，version 1.0.0） |
| 端点 | `POST https://117.62.207.234:8482/api/mcp` |
| 传输 | Streamable HTTP，JSON-RPC 2.0（`Content-Type: application/json`，响应 `application/json; charset=utf-8`） |
| 协议版本 | `2025-03-26`（`initialize` 协商返回） |
| 能力 | `capabilities.tools.listChanged = false`；不提供独立 SSE 流（GET 405）；不维护会话（DELETE 405）；通知消息返回 202 无响应体 |
| 客户端配置示例 | 见下方 JSON |

```json
{
  "mcpServers": {
    "agent-pilot": {
      "type": "http",
      "url": "https://117.62.207.234:8482/api/mcp",
      "headers": { "Authorization": "Bearer <accessToken>" }
    }
  }
}
```

### 7.2 鉴权方式

1. 用账号经统一 SSO 登录换取平台 token（脚本/Agent 可用 `agent@sso.com`，或人工在页面登录后从会话取 token）；
2. 每个请求带 `Authorization: Bearer <token>`；token 对应用户即工具执行身份（`whoami` 可查）；
3. 权限遵循该用户在目标项目的角色（Admin > Member > Viewer），越权调用返回工具错误（`isError: true`）并附带中文原因。

```bash
# 1) SSO 登录换票（示例：agent 账号）
curl -sk -X POST https://117.62.207.234:8483/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"agent@sso.com","password":"***","clientId":"agentpilot","redirectUri":"https://117.62.207.234:8482/api/auth/sso/callback","state":"mcp","next":"/"}'
# 返回 {"redirectUrl":"https://.../api/auth/sso/callback?ticket=..."}，访问 redirectUrl（不跟随跳转）从 Location 的 fragment 取 accessToken
```

### 7.3 协议方法

| 方法 | 说明 | 成功返回 |
| --- | --- | --- |
| `initialize` | 协商协议版本与能力，返回 `serverInfo`、`instructions` | `{ protocolVersion, capabilities, serverInfo, instructions }` |
| `ping` | 存活检测 | `{}` |
| `tools/list` | 列出全部 23 个工具及 JSON Schema（`inputSchema`） | `{ tools: [...] }` |
| `tools/call` | 执行工具：`params: { name, arguments }` | `{ content: [{ type: "text", text: "<JSON>" }], isError: false }` |
| 通知（无 `id`，如 `notifications/initialized`） | 无需响应 | HTTP 202 |

协议级错误（JSON-RPC `error`）：`-32700` Parse error（含请求体为空）、`-32600` Invalid Request（非对象/非 `2.0`/缺 `method`）、`-32601` Method not found、`-32603` Internal error。
工具级错误（参数缺失/业务/权限失败）：返回正常 JSON-RPC 结果，但 `isError: true` 且 `content[0].text` 为中文错误信息（例如 `未知工具：xxx。可调用 tools/list 查看可用工具。`、`项目 AP 不存在状态列「xxx」。可用列：...`、`必须提供 issueKey（如 AP-1）或 issueId。`）。
支持批量请求（JSON 数组），按顺序逐条处理，通知类子请求不产生响应项。

### 7.4 工具清单（共 23 个）

**A. 只读查询（14 个）**

| 工具 | 必填参数 | 主要参数 / 返回 |
| --- | --- | --- |
| `whoami` | — | 当前用户 id / 邮箱 / 显示名与可访问项目 |
| `list_projects` | — | 可见项目（key、名称、描述、我的角色、各状态数量） |
| `get_project` | `projectKey` | 项目详情：工作流列（含列 id）、成员、我的角色 |
| `get_board` | `projectKey` | 可选 `sprintId`；按列分组的看板卡片、进行中迭代 |
| `list_issues` | `projectKey` | `search / type / priority / columnId / sprintId / assigneeId / unassigned / backlog / sort(rank\|updated\|created\|priority) / page / pageSize(默认50，最大200)` |
| `get_issue` | `issueKey` 或 `issueId` | 详情：描述、状态列、负责人、评论、附件 |
| `list_comments` | `issueKey` 或 `issueId` | 评论（按时间升序） |
| `list_sprints` | `projectKey` | 迭代列表、状态、起止日期、完成度 |
| `get_dashboard` | `projectKey` | 状态/类型/优先级/负责人分布、迭代进度与趋势 |
| `list_issue_history` | `issueKey` 或 `issueId` | `page`（默认 1）、`pageSize`（默认 20，最大 100）；最新在前 |
| `list_agent_activities` | — | `search / sortBy(processedAt\|agentName\|projectName\|startedAt\|finishedAt) / sortDir / page / pageSize` |
| `list_agents` | — | `search`；全部 Agent 状态（在线/工作中/空闲/离线/已停止）、当前工单任务、已处理时长、待处理指令数 |
| `list_agent_commands` | — | `agentName / status(pending\|delivered\|done\|failed) / limit(默认50，最大200)` |
| `check_agent_heartbeat` | — | 可选 `name`（不传检测全部）；最后心跳、距上次秒数、下次应上报时间、是否超时与超时秒数 |

**B. 写入类（5 个）**

| 工具 | 必填参数 | 说明 |
| --- | --- | --- |
| `create_issue` | `projectKey`, `title`（≤255） | 可选 `description`(HTML)、`type`(默认 Task)、`priority`(默认 Medium)、`columnId`、`sprintId`、`assigneeId`、`storyPoints`、`dueDate`、`autoExecute`(默认 true) |
| `update_issue` | `issueKey` 或 `issueId` | 仅更新显式传入字段：`title/description/type/priority/columnId/sprintId/assigneeId/storyPoints/dueDate/autoExecute`；`null` 清空可空字段 |
| `move_issue` | `issueKey`/`issueId` + `columnId` 或 `columnName` | 可选 `beforeIssueId`（列内插入位置）；`expectedFromColumnId` 或 `expectedFrom` 做 CAS 条件移动（领取工单必用）；列名兼容 `To Do/Pending Review/Done/待回复` 等别名，返回不存在时列出可用列 |
| `add_comment` | `body`（≤4000 字符）+ `issueKey`/`issueId` | 支持纯文本（`\n`、`- `、`1. `、`**加粗**`、`` `代码` `` 自动渲染）或 HTML 白名单富文本；可内嵌 `<img src="/api/attachments/{id}/download">` |
| `report_agent_activity` | `projectName`, `startedAt`, `finishedAt` | 可选 `agentName`（缺省取当前用户显示名）、`issueKey`、`summary`（≤1000 字符）登记 Agent 处理日志 |

**C. Agent 管理（4 个）**

| 工具 | 必填参数 | 说明 |
| --- | --- | --- |
| `register_agent` | `name` | 可选 `agentType`（如 WorkBuddy / 千问Go / Cloud）；已存在则刷新心跳，返回状态与处理时长 |
| `heartbeat` | `name` | 可选 `agentType / status(idle\|working\|stopped) / currentIssueKey / currentTask / startedAt`；**要求每 5 分钟上报一次** |
| `report_agent_status` | `name` | 同 `heartbeat`（不传 status 且带工单/任务时视为 working） |
| `ack_agent_command` | `commandId` | 可选 `status(delivered\|done\|failed)`、`result`（≤1000）；done 时「开始」指令恢复空闲、「结束」指令置已停止 |

### 7.5 调用示例

**① initialize**

```bash
curl -sk -X POST https://117.62.207.234:8482/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"my-agent","version":"1.0"}}}'
```

**② tools/list**

```bash
curl -sk -X POST https://117.62.207.234:8482/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

**③ 查看工单（tools/call）**

```bash
curl -sk -X POST https://117.62.207.234:8482/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_issue","arguments":{"issueKey":"AP-1"}}}'
```

返回示例（`content[0].text` 为 JSON 字符串）：

```json
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"{\"id\":123,\"key\":\"AP-1\",\"title\":\"...\",\"column\":{\"id\":14,\"name\":\"Todo\",\"category\":\"Todo\"},\"comments\":[],\"attachments\":[]}"}],"isError":false}}
```

**④ 创建工单**

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"create_issue","arguments":{"projectKey":"AP","title":"修复登录页样式","description":"<p>详情见截图</p>","type":"Bug","priority":"High"}}}
```

**⑤ 原子领取（CAS 条件移动，防抢单）**

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"move_issue","arguments":{"issueKey":"AP-123","columnName":"In Progress","expectedFromColumnId":14}}}
```

若工单已被他人移出「待办（14）」，返回 `isError: true` 的冲突错误，不执行移动。

**⑥ 评论 + 心跳 + 处理日志**

```json
[
  {"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"add_comment","arguments":{"issueKey":"AP-123","body":"[Work Buddy] 状态：待办 → 进行中。已开始处理。"}}},
  {"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"heartbeat","arguments":{"name":"Work Buddy","status":"working","currentIssueKey":"AP-123","currentTask":"处理 AP-123"}}},
  {"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"report_agent_activity","arguments":{"projectName":"Agent Pilot","agentName":"Work Buddy","startedAt":"2026-12-29T04:30:00Z","finishedAt":"2026-12-29T05:00:00Z","issueKey":"AP-123","summary":"修复完成并上线"}}}
]
```

**⑦ 心跳检测**

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"check_agent_heartbeat","arguments":{"name":"Work Buddy"}}}
```

### 7.6 权限校验

| 操作 | Viewer | Member | Admin |
| --- | --- | --- | --- |
| 读取项目/看板/列表/工单/评论/历史/迭代/仪表盘/Agent 列表 | ✅ | ✅ | ✅ |
| 创建/更新/移动工单、发表与编辑自己的评论、上传附件 | ❌ | ✅ | ✅ |
| 删除他人评论/附件、成员与角色管理、列与 WIP 配置、项目设置 | ❌ | ❌ | ✅ |
| 删除项目 | ❌ | ❌ | ✅ |
| `report_agent_activity` 登记处理日志 | ❌(写入) | ✅ | ✅ |
| MCP 工具本身（`heartbeat` / `register_agent` / `list_*` 等） | 遵循 token 用户身份与项目角色；非项目成员访问该项目工具返回无权限错误 | | |

实现位置：`ProjectAccessService`（REST）与 `McpService`（MCP 工具复用同一权限服务）；`GET /api/mcp`、`DELETE /api/mcp` 返回 405；跨项目全局接口（`GET /api/issues`）只返回当前用户可见项目的数据。

### 7.7 调用限流与配额（现状）

| 项 | 现状 |
| --- | --- |
| 登录限流 | `POST /api/auth/login` 已启用按客户端 IP 的固定窗口限流（防 PBKDF2 暴力破解 / CPU DoS），超限 429 |
| MCP 端点 | 尚无独立的按用户/令牌限流与并发上限；单请求体上限 1MB；通过 JWT 与项目角色鉴权 |
| 列表工具 | `pageSize` 最大 200（`list_issues`）/ 100（历史与日志）；避免一次拉取全量 |
| 接入建议 | 外部 Agent 心跳间隔 ≥5 分钟；轮询待办列表间隔 ≥15~30 秒；批量请求合并多条 `tools/call`；写操作串行；避免无意义重复评论 |
| 后续规划 | 对 `/api/mcp` 增加令牌级每分钟配额与并发控制、返回 429 + `Retry-After`；日志保留期与 MCP 请求/响应体冷热分离（见 AP-296） |

### 7.8 日志埋点

- **API 日志**：`RequestLoggingMiddleware` 对每个 `/api/*` 请求写入 `ApiLogs`：方法、路径、路由模板、QueryString（敏感参数打码）、状态码、耗时 ms、响应字节、是否成功、`X-Correlation-Id`；
- **MCP 专项字段**：`McpMethod`（如 `tools/call`）、`McpTool`（如 `add_comment`）、`CallerIdentity`（如 `Agent (agent@sso.com)`）、`RequestBody` / `ResponseBody`（仅 MCP，最多 64K 字符，超出截断并提示）；
- **写入方式**：`ApiLogWriter` 后台服务通过有界 `Channel`（容量 2000）接收，每 250ms 批量写库（每批 ≤100），队列满时丢弃最旧样本（DropOldest）以保护接口时延；
- **查询方式**：页面「设置 → API 日志 / API 性能」，或 `GET /api/logs?mcp=true&mcpMethod=...&search=...`；支持按范围清理 `DELETE /api/logs?range=1h|24h|7d|30d|all`；
- **业务日志**：Agent 处理日志（`report_agent_activity`）、Agent 活动日志、Release 日志、自动化运行日志。

### 7.9 常见错误与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| HTTP 401 `未登录或登录已过期` | 缺少 token / token 过期（8h）/ 用户不存在 | 重新经 SSO 换取 `accessToken` |
| HTTP 403 | token 用户不是该项目成员或角色不足 | 联系项目 Admin 添加成员或调整角色 |
| HTTP 429 `请求过于频繁，请稍后再试。` | 触发登录限流（按 IP） | 降低频率，稍后重试 |
| `isError: true`，`缺少必填参数 xxx` | `arguments` 未传必填字段 | 对照 `tools/list` 的 `inputSchema.required` |
| `isError: true`，`未知工具：xxx` | 工具名拼写错误或大小写不符 | 调 `tools/list` 确认工具名（下划线小写） |
| `isError: true`，`项目 AP 不存在状态列「xxx」。可用列：...` | `columnName` 不匹配 | 改用 `columnId`（先 `get_project`）或按返回的可用列名传 |
| 移动工单返回冲突 | 并发领取：工单已不在期望列 | 重新 `list_issues` 取下一个待办，勿重试同一单 |
| 请求体过大（413/400） | `/api/mcp` 单请求超过 1MB | 拆分批量请求或缩减正文（评论 ≤4000 字符） |
| 排查链路问题 | — | 记录响应头 `X-Correlation-Id`，到「设置 → API 日志」按关键词/时间检索 |

### 7.10 接入最佳实践

1. 启动时调 `whoami` / `list_projects` 校验 token 与权限；
2. 用 `list_issues`（`columnId=待办列 id`、`sort=updated`、`pageSize≤50`）轮询待办；
3. 领取时用 `move_issue` + `expectedFromColumnId` 做 CAS，失败则换下一单；
4. 处理中每 5 分钟 `heartbeat`（带 `currentIssueKey/currentTask`），任务切换及时更新 `startedAt`；
5. 所有阶段变更用 `add_comment` 记录（首行 `[Work Buddy] 状态：A → B。…`），评论内不写未脱敏的 URL/token；
6. 完成后 `report_agent_activity` 登记处理时长与摘要；
7. 客户端应对 `isError: true` 与网络超时做重试策略（写操作需幂等：先查询当前状态再操作），不要把 5xx/429 当成功。

## 8. 非功能性需求

| 维度 | 要求 / 现状 |
| --- | --- |
| 性能 | 线上 24h 85,799 次调用，平均 22.3ms、P95 70ms、P99 193ms；慢接口与优化项见 `docs/AP-296-optimization-report.md` |
| 可用性 | systemd 常驻 + `/api/health` 健康检查；发布采用增量硬链接，秒级切换；建议健康检查失败自动回滚 |
| 安全 | JWT 全项校验、密钥 ≥32 字节、登录限流、CORS 白名单、富文本前端白名单渲染、敏感参数脱敏；待补：MCP 限流、服务端富文本清洗、附件大小与类型白名单 |
| 可观测性 | API 日志 + 性能统计 + 系统监控 + 自动化日志；待补：主动告警、日志队列丢弃指标、前端错误上报 |
| 数据 | MSSQL；附件二进制入库；建议日志保留期与冷热分离、定期备份与事务日志截断（当前 LDF 612MB > 数据 478MB） |
| 兼容性 | 桌面浏览器为主（Chrome/Edge 最新版）；窄屏响应式逐步完善（AP-296 提出筛选区适配） |

## 9. 部署与发布

1. 本地/CI 构建：`npm run build`（`tsc --noEmit && vite build`）→ `dotnet publish`（Release，linux-x64）；
2. `deploy/deploy.sh` 打包生成 release 清单（`release_manifest.json`），`scp` 上传归档与 `install-server.sh` / `stage-release.sh` / `agent-pilot.service` 到服务器 `/tmp`；
3. 远端 `stage-release.sh` 解包到 `/opt/agent-pilot/releases/<releaseId>`，按文件清单与上一版本逐文件校验，未变文件硬链接复用（AP-249 增量发布）；
4. 切换 `current` 软链并重启 `agent-pilot.service`；远端 `curl http://127.0.0.1:<port>/api/health` 返回 `{"status":"ok"}`；
5. 登记 Release 日志：`POST /api/release-logs`（项目名、releaseId、包大小、起止时间、不可用毫秒）；
6. 纯文档改动（如 `docs/*.md`）无需部署，合并 main 即可。

## 10. 附录

### 10.1 状态映射速查

| category | 后端列名（默认） | 默认中文 | MCP `columnName` 可用值（大小写不敏感） |
| --- | --- | --- | --- |
| Draft | Draft | 草稿 | Draft / 草稿 |
| Todo | Todo | 待办 | Todo / To Do / 待办 |
| InProgress | In Progress | 进行中 | In Progress / 进行中 |
| WaitingReply | Waiting Reply | 待回复 | Waiting Reply / 待回复 / 等待回复 |
| PendingRelease | Pending Release | 待发布 | Pending Release / 待发布 |
| PendingReview | Pending Verification | 待验收 | Pending Verification / Pending Review / Done / 待验收 / 待验证 |
| Closed | Closed | 已关闭 | Closed / 已关闭 |

### 10.2 环境地址

| 服务 | 地址 |
| --- | --- |
| Agent Pilot 站点 / REST / MCP | <https://117.62.207.234:8482>（MCP：`/api/mcp`，健康检查：`/api/health`） |
| 统一 SSO | <https://117.62.207.234:8483> |
| Folio 文档站 | <http://117.62.207.234:8085> / <https://117.62.207.234:8485> |
| 代码仓库 | <https://github.com/188867052/agent-pilot> |
| API 文档（Swagger） | <https://117.62.207.234:8482/swagger> |

### 10.3 相关文档

- `docs/AP-199-mcp-optimization.md`：MCP 性能优化
- `docs/AP-211-agent-management-research.md`：Agent 管理模块调研与实现
- `docs/AP-213-mcp-claim-contention.md`：MCP 领取并发与防抢单
- `docs/AP-235-mcp-workflow-rules.md`：MCP 工作流规则
- `docs/AP-244-multi-agent-concurrency.md`：多 Agent 并发与死锁风险
- `docs/AP-249-incremental-update.md`：增量发布方案
- `docs/AP-253-data-persistence-audit.md`：数据落库审计
- `docs/AP-283-waiting-reply-status.md`：待回复状态
- `docs/AP-296-optimization-report.md`：五方向优化调研报告
- `README.md`：项目快速开始与 MCP 接入摘要
