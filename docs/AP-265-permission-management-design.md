# Agent Pilot 权限管理设计方案（用户 / 角色 / 数据权限）

- 关联工单：AP-265（调研：权限管理-用户，角色，数据权限）
- 版本：v1.0（2026-12-29 初稿，待人工评审）
- 状态：方案设计，不含运行代码改动（本工单 `autoExecute=false`，文档留在分支待人工决定是否合并）
- 基线：`main`（含 AP-303 状态字典、AP-305 附件策略与 MCP 限流）

---

## 1. 背景与问题

目前 Agent Pilot 只有「项目成员角色」一层粗粒度权限（`Viewer < Member < Admin`），存在四个明显短板：

1. **没有全局身份分级**：除项目成员外没有「系统管理员」概念，`UiSettings`、`SystemVariables`、`Automation`、`Agents`、`WorkBuddy` 配置、`ReleaseLogs` 写入等全局接口只校验「已登录」，任何注册用户（含只读成员）都能改全局配置。
2. **权限点不可细分**：项目内 Viewer 能做什么、Member 能做什么只由 `ProjectRole` 数值比较决定，无法表达「能改工单但不能删评论」「能看 Release 日志但不能写」「能上传附件但不能删他人附件」等诉求。
3. **没有数据权限（行级范围）**：只要在项目内，Viewer 可以看到项目全部工单；无法限制「只看自己上报/经办的工单」「外包成员仅看指定工单」。
4. **Agent 账号与人类账号同权**：`agent@sso.com` 这类账号与人类共用 `ProjectMember.Role`，无法区分「Agent 可写工单但不可改全局配置 / 不可管理成员」，也无法按 token 收窄 MCP 能力。

目标：在**不破坏现有 3 角色用法**的前提下，引入「全局角色 + 项目角色 + 权限点 + 数据范围」四层模型，前后端、REST、MCP 共用同一套判定。

---

## 2. 现状盘点（基于 main 代码）

### 2.1 身份与认证

- 所有账号都是 `Users` 表一行（`backend/api/Models/User.cs`：`Id / Email / DisplayName / PasswordHash / AvatarColor / CreatedAtUtc`），人类与 Agent 无区分字段。
- 认证为 JWT Bearer；REST 控制器统一 `[Authorize]`，业务方法内通过 `User.RequireUserId()` 取当前用户 id。
- `/api/mcp`（`McpController`）同样以 token 所属用户身份执行工具，权限判定复用 `McpService` → `ProjectAccessService`。

### 2.2 现有角色与判定入口

- 角色定义：`backend/api/Models/DomainEnums.cs` 的 `ProjectRole { Viewer = 0, Member = 1, Admin = 2 }`，按「数值越大权限越高」比较。
- 成员关系：`backend/api/Models/ProjectMember.cs`（`ProjectId + UserId + Role + JoinedAtUtc`，联合主键）。
- 唯一判定入口：`backend/api/Services/ProjectAccessService.cs`
  - `RequireProjectAsync(projectKey, userId, minimum)` / `RequireIssueAsync(issueId, userId, minimum)` / `MatchColumn`…；
  - 私有 `EnsureRole(membership, minimum)`：非成员 403「无权访问该项目」，低于最低角色 403（`Admin → 需要项目管理员权限。`，其余 → `只读成员无法执行该操作。`）。
- 各服务的实际下限（抽样）：
  - Viewer：`IssueService` 读列表/详情、`CommentService` 读评论、`BoardService`、`DashboardService`、`SprintsController` 读、`McpService` 读类工具；
  - Member：建/改/移动工单、加/改评论、上传附件、MCP 写类工具；
  - Admin：项目设置、成员增删改、工作流列/状态配置（`ProjectService`、`WorkflowService`）。
- 归属类特例：`CommentService` 删除评论时 `ownerId != userId && membership.Role != Admin` 才拒绝；附件删除类似。

### 2.3 缺口清单

| # | 缺口 | 位置 | 影响 |
| --- | --- | --- | --- |
| G1 | 全局配置接口只校验登录态 | `UiSettingsController`、`SystemVariablesController`、`AutomationController`、`AgentsController`（写）、`WorkBuddyController`（写）、`ReleaseLogsController.POST`、`AlertsController`（确认/删除） | 任意登录用户可改全局配置、触发自动化、写 Release 日志 |
| G2 | 无「系统管理员 / 审计只读」全局角色 | `User` 模型无字段 | 无法区分平台管理员与普通用户 |
| G3 | 权限点写死在 `minimum = ProjectRole.Xxx` | `ProjectAccessService` 及 20+ 调用点 | 无法做细粒度（如「可写工单不可管成员」）或自定义角色 |
| G4 | 无行级数据范围 | `IssueService`、`McpService`、`BoardService` 列表查询均按项目全量 | 无法做到「仅本人相关」「仅指定范围」 |
| G5 | 前端按 `project.myRole === "Admin"` 局部判断 | `project-settings-panel.tsx` 等 | 按钮显隐与后端权限点不一致，容易出现「点了才 403」 |
| G6 | Agent 账号与人类同权 | `Users` / `ProjectMember` | 无法约束 Agent 只做被授权的事，也不便审计 |

---

## 3. 设计目标与原则

1. **默认拒绝 + 最小权限**：未显式授予的权限点一律拒绝；全局配置默认只有系统管理员可写。
2. **单一判定源**：权限点、角色→权限点映射、数据范围规则只在后端一处定义（沿用 AP-303 `StatusDictionary` 的单一来源做法），REST 与 MCP 共用；前端只消费 `/api/me/permissions` 做展示。
3. **向后兼容**：存量 `ProjectRole`（Viewer / Member / Admin）语义完全保留，作为内置角色映射到权限点集合；存量接口返回码保持 403 与既有文案（避免现有测试与看板交互回归）。
4. **可渐进落地**：先「收紧全局接口 + 权限点框架」（P1），再「数据范围」（P2），最后「自定义角色与审计报表」（P3），每期可独立上线、可灰度观察。
5. **可观测**：所有拒绝记录结构化日志（userId、permission、resource、scope），便于灰度期发现误拦。

---

## 4. 权限模型

### 4.1 概念模型

```text
User ──(PlatformRole: SystemAdmin | Auditor | User)──▶ 全局角色（1 个）
  │
  └─(ProjectMember.Role: Viewer | Member | Admin)──▶ 项目角色（每项目 1 个）
          │
          ▼
     权限点集合（Permission）  +  数据范围（DataScope）
```

判定顺序（单次请求）：

1. 取用户 `PlatformRole`；`SystemAdmin` 直接放行全部权限点，不再看项目成员（仍需记录操作日志）。
2. 非成员访问项目：403（保持现状；「公开只读项目」作为 P3 可选扩展）。
3. 取该项目内 `ProjectMember.Role` 对应内置权限点集合（P3 支持自定义角色后为多角色并集）。
4. 校验所需权限点；通过后再按数据范围（§4.5）过滤可见行。

### 4.2 全局角色（`Users.PlatformRole`）

| 值 | 含义 | 典型账号 |
| --- | --- | --- |
| `User`（默认） | 普通用户，权限完全由项目角色决定 | 普通成员、外部协作 |
| `Auditor` | 全局只读审计：可读所有项目、API 日志、系统指标、告警、Release 日志、Agent 状态，不可写任何业务数据 | 运维/审计 |
| `SystemAdmin` | 平台管理员：全部权限点 + 全局配置写 + 成员/项目生命周期管理 | 管理员账号 |

> Agent 账号默认 `User`，在需要时加入具体项目为 `Member`；`SystemAdmin` 不允许授予 Agent 账号（服务端校验）。是否引入独立的 `Service` 类型（仅 MCP Token、不可登录 Web）列为开放问题 Q3。

### 4.3 项目角色（沿用内置 3 角色）

| 角色 | 定位 | 说明 |
| --- | --- | --- |
| `Viewer`（只读） | 仅浏览与评论只读 | 可读工单/评论/附件/看板/仪表盘，可读 Release 日志 |
| `Member`（成员） | 日常协作 | 在建工单、改工单、移动、排迭代、评论、上传附件、调 MCP 写工具 |
| `Admin`（项目管理员） | 项目治理 | 额外可改项目设置、管理成员、配置工作流列/状态、管理自动化开关 |

### 4.4 权限点清单（`Permissions` 常量）

| 分组 | 权限点 | 说明 |
| --- | --- | --- |
| 工单 | `issue.read` | 查看工单列表/详情/搜索（受数据范围约束） |
| | `issue.create` | 新建工单 |
| | `issue.update` | 改标题/描述/优先级/类型/负责人/迭代/日期等字段 |
| | `issue.transition` | 移动工单列（状态流转） |
| | `issue.delete` | 删除工单 |
| 评论 | `comment.read` / `comment.write` | 读 / 发评论 |
| | `comment.delete.own` / `comment.delete.any` | 删自己 / 删任意评论 |
| 附件 | `attachment.read` / `attachment.upload` | 下载 / 上传 |
| | `attachment.delete.own` / `attachment.delete.any` | 删自己 / 删任意附件 |
| 迭代 | `sprint.read` / `sprint.manage` | 查看 / 创建与修改迭代 |
| 项目 | `project.read` | 查看项目、成员列表、README |
| | `project.create` | 创建项目（默认 `User` 也可建，按需收紧） |
| | `project.update` | 改项目名/代号/负责人/默认 release 环境 |
| | `project.member.manage` | 增删成员、改成员角色 |
| | `project.workflow.manage` | 增删改工作流列/状态配置 |
| | `project.delete` | 归档/删除项目（P3） |
| 发布 | `release.read` | 读 Release 日志 |
| | `release.write` | 登记 Release 日志 |
| 自动化 | `automation.read` / `automation.manage` | 读配置与日志 / 改配置、执行、清日志 |
| 全局设置 | `settings.ui.read` / `settings.ui.write` | 界面设置（导航、显示偏好） |
| | `settings.system.read` / `settings.system.write` | 系统变量（SSO、部署、连接器等） |
| Agent | `agent.read` | 查看 Agent 状态、心跳、指令 |
| | `agent.manage` | 注册/改 Agent、发指令、管理集成 |
| 集成 | `workbuddy.read` / `workbuddy.manage` | WorkBuddy 集成配置、发送任务 |
| 可观测 | `observability.read` | API 日志、性能统计、系统指标、告警列表 |
| | `observability.manage` | 告警确认/删除、性能数据清理（P3） |
| MCP | `mcp.use` | 调用 `/api/mcp`（再叠加具体工具对应权限点） |

### 4.5 数据范围（`DataScope`）

| 范围 | 含义 | 适用 |
| --- | --- | --- |
| `All` | 项目内全部工单 | 内置 `Admin`、`Member`、`Viewer` 默认 |
| `Project`（预留） | 指定项目集合 | 为「跨项目只读」预留（P3） |
| `Own` | 仅与我相关：我上报、我经办、或我参与过评论的工单 | 新增可选成员范围（`ProjectMembers.DataScope`） |

落地要点：

- 数据范围只影响**读**（列表、搜索、看板、仪表盘、Backlog、导出、MCP `list_issues` / `search` 类工具、附件下载的工单归属校验）；写入仍需 `ProjectMember` + 对应权限点。
- 约束在查询层统一追加，不依赖各调用点自觉：`IssueQueryScope.Apply(IQueryable<Issue>, AccessContext)`；`McpService` 的列表/搜索、`BoardService`、`DashboardService` 一律走同一扩展方法，代码评审禁止直接 `db.Issues` 裸查（可用分析器/单测守护）。
- `Own` 的计算口径：`ReporterId == userId || AssigneeId == userId || Comments.Any(c => c.AuthorId == userId)`（必要时加索引/预计算 `IssueParticipants`，P2 评估）。
- 越权访问单条（非 `All` 且不在范围内）返回 404 而非 403（避免暴露存在性），列表则静默过滤。

### 4.6 内置角色 → 权限点矩阵

| 权限点 | SystemAdmin | Auditor | 项目 Admin | 项目 Member | 项目 Viewer |
| --- | :---: | :---: | :---: | :---: | :---: |
| `issue.read` | ✔ | ✔（全项目） | ✔ | ✔ | ✔ |
| `issue.create` / `update` / `transition` | ✔ | — | ✔ | ✔ | — |
| `issue.delete` | ✔ | — | ✔ | — | — |
| `comment.read` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `comment.write` | ✔ | — | ✔ | ✔ | — |
| `comment.delete.own` | ✔ | — | ✔ | ✔ | —（无写权限即无评论可删） |
| `comment.delete.any` | ✔ | — | ✔ | — | — |
| `attachment.read` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `attachment.upload` | ✔ | — | ✔ | ✔ | — |
| `attachment.delete.own` / `.any` | ✔ | — | ✔ | 仅 own | — |
| `sprint.read` / `sprint.manage` | ✔ | 读 | ✔ | 读 | 读 |
| `project.read` | ✔ | ✔ | ✔ | ✔ | ✔ |
| `project.update` / `project.member.manage` / `project.workflow.manage` | ✔ | — | ✔ | — | — |
| `project.create` | ✔ | — | ✔（创建者默认 Admin） | ✔ | — |
| `release.read` / `release.write` | ✔ | 读 | 读 | 读 | 读 |
| `automation.read` / `automation.manage` | ✔ | 读 | 读 | — | — |
| `settings.ui.read` / `.write` | ✔ | 读 | 读 / — | 读 / — | 读 / — |
| `settings.system.read` / `.write` | ✔ | 读 | — | — | — |
| `agent.read` / `agent.manage` | ✔ | 读 | 读 | — | — |
| `workbuddy.read` / `.manage` | ✔ | 读 | — | — | — |
| `observability.read` / `.manage` | ✔ | 读 / — | — | — | — |
| `mcp.use` | ✔ | 读类工具 | ✔ | ✔ | 读类工具 |

> 说明：`release.write` 对内仍保留给项目 Admin/Agent，但 Agent 登记 Release 日志走 MCP 或内部服务账号时可按 `SystemAdmin` 校验；具体见 Q2。`audit` 类只读权限默认给 `Auditor` 全局、`Admin` 项目内。

---

## 5. 技术方案

### 5.1 数据模型（DDL 草案，P1 仅第 1 步）

```sql
-- P1：全局角色挂在 Users，单值枚举，避免多表 join
ALTER TABLE Users ADD PlatformRole NVARCHAR(32) NOT NULL
    CONSTRAINT DF_Users_PlatformRole DEFAULT ('User');   -- User | Auditor | SystemAdmin

-- P2：项目成员数据范围（默认 All，保持存量行为）
ALTER TABLE ProjectMembers ADD DataScope NVARCHAR(16) NOT NULL
    CONSTRAINT DF_ProjectMembers_DataScope DEFAULT ('All');  -- All | Own

-- P3：自定义角色（可选，不改变内置三角色）
CREATE TABLE Roles (
    Id INT IDENTITY PRIMARY KEY,
    ProjectId INT NULL,                -- NULL = 全局自定义角色
    Name NVARCHAR(64) NOT NULL,
    IsBuiltin BIT NOT NULL DEFAULT 0,
    CreatedAtUtc DATETIME2 NOT NULL
);
CREATE TABLE RolePermissions (
    RoleId INT NOT NULL REFERENCES Roles(Id),
    PermissionKey NVARCHAR(64) NOT NULL,
    PRIMARY KEY (RoleId, PermissionKey)
);
CREATE TABLE UserRoles (
    UserId INT NOT NULL REFERENCES Users(Id),
    RoleId INT NOT NULL REFERENCES Roles(Id),
    PRIMARY KEY (UserId, RoleId)
);
```

迁移注意（沿用仓库 `Migrations/` 规范）：结构变更走 Schema 脚本 + `once/` 数据脚本；`once` 脚本须登记 `_Order.txt` 且幂等（AP-270 教训）；生产先备份再执行。

### 5.2 权限点定义与判定

- 新增 `backend/api/Models/Permissions.cs`：`public static class Permissions`（全部常量 + `RolePermissions.ForBuiltin(ProjectRole)` + `GlobalPermissions.For(PlatformRole)` + `All` 列表），作为唯一契约。
- 新增 `backend/api/Services/PermissionService.cs`：
  ```csharp
  public sealed record AccessContext(int UserId, PlatformRole Platform, bool IsMember,
      ProjectRole Role, DataScope Scope, IReadOnlySet<string> Permissions)
  {
      public bool Has(string permission) => Permissions.Contains(permission);
  }
  // GetProjectAccessAsync(userId, projectId) / GetIssueAccessAsync(userId, issueId)
  ```
  `ProjectAccessService` 保留现有签名（内部委托 `PermissionService` 并按内置角色映射检查），避免 20+ 调用点同时改；新增重载 `RequirePermissionAsync(projectKey, userId, string permission)` 与 `RequireIssuePermissionAsync(issueId, userId, string permission)`。
- 接口层可选 `[RequirePermission("settings.system.write")]` 特性（`IAuthorizationFilter`）+ `HttpContext.Items` 填 `AccessContext`，减少漏判；对必须拿到项目上下文的接口继续在 Service 内校验。
- 统一拒绝响应：403 JSON `{ "message": "...", "code": "permission_denied", "permission": "settings.system.write" }`，文案沿用现有「只读成员无法执行该操作。」/「需要项目管理员权限。」；MCP 侧返回 `isError: true` 文本与现有风格一致（参考 AP-303 `McpServiceTests` 的 Viewer 回归断言）。

### 5.3 全局接口收紧清单（对应 G1）

| 控制器 / 动作 | 现状 | 目标权限点 |
| --- | --- | --- |
| `UiSettingsController.PUT {key}` | 任意登录用户 | `settings.ui.write`（或 `SystemAdmin`） |
| `SystemVariablesController.PUT {key}` | 任意登录用户 | `settings.system.write` |
| `AutomationController.PUT` / `POST run` / `DELETE logs` | 任意登录用户 | `automation.manage` |
| `AgentsController` 写动作（注册/改/指令/ack） | 任意登录用户 | `agent.manage`（`heartbeat` 允许 Agent 自身 token） |
| `WorkBuddyController.PUT config` / `authorize-url` / `send` | 任意登录用户 | `workbuddy.manage` |
| `ReleaseLogsController.POST` | 任意登录用户 | `release.write`（Agent 走服务账号或 `SystemAdmin`） |
| `AlertsController` 写动作、`ApiLogs` / `SystemMetrics` / `ApiPerformance` GET | 任意登录用户 | 写：`observability.manage`；读：`observability.read` |
| `ProjectsController.POST`（创建项目） | 任意登录用户 | `project.create` |

### 5.4 数据范围落地（P2）

- `AccessContext.Scope` 由 `ProjectMembers.DataScope` 决定；`SystemAdmin` / `Auditor` 恒为 `All`。
- 新增 `backend/api/Services/IssueScopeExtensions.cs`：
  ```csharp
  public static IQueryable<Issue> ApplyIssueScope(this IQueryable<Issue> query, AccessContext ctx) =>
      ctx.Scope == DataScope.All ? query
      : query.Where(i => i.ReporterId == ctx.UserId || i.AssigneeId == ctx.UserId
                       || i.Comments.Any(c => c.AuthorId == ctx.UserId));
  ```
- 以下读路径必须接入（逐项列在 PR 检查单）：`IssueService.ListAsync / SearchAsync / GetAsync / GetByKeyAsync`、`BoardService.GetBoardAsync`、`DashboardService`、`Backlog`、`McpService` 列表与搜索工具、附件下载（先按 issue 校验 scope）、导出接口（若有）。
- 前端无需感知 scope（列表本身已过滤）；只读成员在自己范围外的工单直达 URL 时展示「无权查看或工单不存在」。

### 5.5 MCP 与 Agent 账号

- 工具 → 权限点映射表（示例）：`list_issues / get_issue / search` → `issue.read`（受 scope）；`create_issue` → `issue.create`；`update_issue / assign / set_sprint` → `issue.update`；`move_issue` → `issue.transition`；`add_comment` → `comment.write`；`upload_attachment` → `attachment.upload`；`report_agent_activity` / `heartbeat` → 自身账号操作，不额外要求项目权限。
- `McpService.ResolveIssueTargetAsync` 改为按对应权限点校验（AP-303 已补 Viewer 写工具拒绝回归，本方案扩展为逐工具矩阵测试）。
- MCP Token 可选 `scope`（P3）：在现有 JWT 基础上为 Agent 账号生成只带 `mcp.use` 的独立 token，泄露后不能调 REST 管理接口。
- `autoExecute` 仍为**项目级开关**（是否允许 Agent 自动 merge/部署），与权限点正交：权限点决定「能不能做」，`autoExecute` 决定「做完要不要人审」。

### 5.6 前端

- `RequireAuth` 登录后调用 `GET /api/me/permissions`（一次性拉取全局权限点 + 各项目角色/权限点/数据范围），存入轻量 store，沿用 AP-303 `loadStatusDictionary` 的「登录后加载一次、测试可 reset」模式（注意不要在 `useStatusConfig` 这类 hook 内隐式发请求，避免干扰既有测试的 fetch 计数）。
- 新增 `usePermission(permission, projectKey?)` 与 `<Can permission="...">` 组件；`project-settings-panel.tsx` 等从 `myRole === "Admin"` 迁移到权限点判断。
- 路由守卫：无权限直接重定向到 403 页并给出所需权限；按钮隐藏或禁用 + tooltip 说明。

---

## 6. 兼容与迁移

1. **存量角色不变**：`ProjectRole` 枚举与 `ProjectMembers.Role` 不改名不改值，`Viewer/Member/Admin` 映射到 §4.6 的权限点集合；现有 403 文案与状态码不变（`McpServiceTests`、`Ap305SecurityTests` 等直接回归）。
2. **系统管理员初始化**：`PlatformRole` 默认 `User`；启动时若不存在任何 `SystemAdmin`，按配置 `Security:InitialAdminEmails`（环境变量 / `AgentPilotOptions`）把匹配邮箱提升为 `SystemAdmin`，并把第一位管理员记录进日志；之后只能由现有 `SystemAdmin` 在「设置 → 成员/权限」授予。
3. **灰度 enforce**：P1 上线带开关 `Security:PermissionEnforce`（默认 `false` = 只记录不拒绝，观察 1 周拒绝日志确认无 Agent/看板脚本被误拦），再切 `true`。切回 `false` 即回滚，无需回滚数据。
4. **Agent 账号**：上线前把 `agent@sso.com` 在各项目保持 `Member`（或 `Admin`，视现状），并确认其不依赖任何被收紧的全局写接口（必要时给 `agent` 账号 `PlatformRole = SystemAdmin` 仅限服务端运维场景，需人工确认，见 Q2）。

---

## 7. 分期实施建议

| 阶段 | 范围 | 交付物 | 预估 |
| --- | --- | --- | --- |
| **P1 权限点框架 + 全局角色 + 全局接口收紧** | `PlatformRole` 列、`Permissions` 契约、`PermissionService`、`/api/me/permissions`、§5.3 全部全局接口收紧、前端 `usePermission` + 设置页按钮/路由守卫、`PermissionEnforce` 开关 | 1–2 个 PR；新增 `PermissionMatrixTests`（矩阵）、全局接口 403 用例、前端权限 hook 用例 | 约 1 个工单（可拆 2 个：后端 / 前端） |
| **P2 数据范围** | `ProjectMembers.DataScope`、`ApplyIssueScope` 覆盖全部读路径、MCP 列表/搜索、附件下载 scope、成员管理 UI 增加「数据范围」下拉 | 1 个 PR；新增 scope 查询测试（Own/All、评论参与、直达 404） | 约 1 个工单 |
| **P3 自定义角色 + 审计** | `Roles / RolePermissions / UserRoles`、角色管理页面、MCP Token scope、权限变更审计日志、`project.delete` 等长尾权限点 | 1–2 个 PR | 按需排期 |

依赖：P2 依赖 P1 的 `AccessContext`；P3 依赖 P1 + P2。与 AP-307（CI/自动回滚）、AP-308（业务指标面板）无冲突，但 AP-308 的统计接口应直接读取 `AccessContext` 做项目/范围过滤。

---

## 8. 验收标准（建议写入后续实现工单）

1. **矩阵测试**：§4.6 每个角色 × 每个权限点均有 `[Theory]` 用例（约 30 × 5），REST 与 MCP 各一套；拒绝文案与状态码符合 §5.2。
2. **全局接口**：`User` 调 `PUT /api/system-variables/{key}`、`PUT /api/automation`、`POST /api/release-logs`、`POST /api/agents` 等全部返回 403 `permission_denied`；`SystemAdmin` 返回 200；`Auditor` 读接口 200、写接口 403。
3. **数据范围**：`DataScope=Own` 的成员列表/搜索/看板/仪表盘/MCP 只能看到「我上报/我经办/我评论过」的工单；直达无权工单返回 404；`All` 行为与现在完全一致。
4. **向后兼容**：现有后端 310、前端 94 文件 385 用例全过；`Viewer` 写操作仍 403（AP-303 回归保持）。
5. **前端**：只读成员不显示「新建/编辑/移动/上传」；无全局写权限不显示「系统变量/自动化/集成」可编辑入口；403 有统一提示并可复制 `X-Correlation-Id`（与 AP-306 的全局 Toast 协同）。
6. **灰度**：`PermissionEnforce=false` 观察期内拒绝日志 0 误拦后切换 `true`。

---

## 9. 风险与开放问题

| # | 问题 | 备选 | 建议 |
| --- | --- | --- | --- |
| Q1 | `Auditor` 是否需要「跨项目只读」？ | 仅读所属项目 / 读全部项目 | 读全部项目（只读），便于审计且不增加写风险 |
| Q2 | Agent 账号（`agent@sso.com`）的全局角色 | `User` + 项目 `Admin` / 直接 `SystemAdmin` | 先 `User` + 项目 `Admin`，仅 `POST /api/release-logs` 保留服务端白名单校验（Agent 登记 Release 日志仍可用），避免 Agent 拥全局配置写权限 |
| Q3 | 是否引入不可登录 Web 的 `Service` 账号类型 | 否（沿用 User） / 是 | P3 再评估，先复用 User + token scope |
| Q4 | `Own` 的口径是否包含「仅 @我 / 关注者」 | 含评论参与 / 仅上报与经办 | 含评论参与（与看板通知语义一致），并预留 `IssueParticipants` 预计算表 |
| Q5 | 自定义角色是否允许跨项目复用 | 项目内自定义 / 全局模板 | P3 先项目内，成熟后再抽全局模板 |

风险：权限误判会阻塞 Agent 自动处理流水线，务必先跑 `PermissionEnforce=false` 灰度并用真实 Agent 心跳/评论/MCP 调用压测 1 周；全局接口收紧需同步通知依赖这些接口的外部脚本（目前已知：Agent 的 Release 日志登记、WorkBuddy 集成回调）。
