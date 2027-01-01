# Agent Pilot 项目指令

> **AI 助手必读**：修改仓库前先阅读本文及对应角色附卷。本文是**唯一强制规则入口**，所有 Agent 必须遵守；附卷只放执行细节、参数与示例，不新增义务。
>
> **动手前必须拉取 main 最新版**：`GET /repos/188867052/agent-pilot/contents/instruction.md?ref=main` 与 `docs/rules/index.json`（见 §0.1.1 / §0.4）；本地副本滞后按旧规范写评论、走流程会被打回（AP-204 曾因此三次返工）。
>
> **附卷加载约定**：按自身项目角色读取 `index.json` 中 `requiredFiles` 列出的文件；入口自洽——即使只读本文，全部「必须 / 禁止」硬约束均已覆盖。

## 0. 最高优先级规则

### 0.1 代码提交必须走 Pull Request（禁止直接 push 到 main）

**任何代码改动都不能直接提交到 `main`。必须：建分支 → 提交 → push → 建 PR → merge 到 main。**

- **分支名 = `AP-<编号>`**（同 issue 可加简短后缀如 `AP-16-doc`）；**一个 issue 只能对应一个 PR**，禁止把多个 issue 改动混入同一分支/PR（AP-101）。
- **逐个处理**：一次只处理一张工单，走完「代码 → 单测 → 单 PR squash merge → 删分支 → 评论 → 置 `待发布`」再开始下一张；优先级 `Highest > High > Medium > Low`，同级按编号。
- **commit title**：`<type>: AP-<编号> <简短描述>`（`feat`/`fix`/`chore`/`docs`/`refactor` 等），squash merge `commit_title` 同格式；无对应 issue 先建单。
- **PR merge 后立即删分支（AP-203，所有项目通用）**：确认 `merged: true` → 删远端 → 本地 `git branch -d` + `git fetch --prune` → 复查 404；**只删本工单自己创建且已确认合并的分支**，禁止批量清理或删他人分支；失败须在收尾 comment 注明分支名与原因。**收尾 comment 逐条列 `- **已删除分支**：<分支名或 PR 链接>`，没有写「无」**（AP-233）。
- **仓库**：`https://github.com/188867052/agent-pilot`（私有，匿名 API 返回 404）；**认证一律走 GitHub REST API 非交互式通道**，token 从本机凭据管理器静默读取且**必须带 `username`**，禁止任何弹窗/等待人工输入的流程（详见 §0.1.1 与 `docs/rules/github-api-cookbook.md`）。
- **上传文件内容按二进制读取、统一 LF 后 base64**（Windows `core.autocrlf=true` 会造成整文件 diff）；**提交后复查 PR `additions/deletions`**，异常增大立即修正重提。
- **看板工单读写一律走 MCP（§0.4）**；附件上传走 `POST /api/issues/<IssueId>/attachments`。

**`autoExecute` 开关**（`get_issue` 返回，默认 `true`）：
- `true`：走完整流程至 squash merge → 删分支 → 置 `待发布`（**不部署**）。
- `false`：**只建分支 + PR，不 merge、不部署、不入队 `待发布`**；把工单由 `进行中` 移到 `待回复`，评论首行写 `[需要回复]` 并注明「代码在分支 `<branch>`，等待人工决定是否合并/部署」；人工答复后按决定继续。`待回复` 不算完成，也不参与超期自动回退。

**状态流转速览（按角色，AP-368）**：下图仅作速览，执行以下方「8 状态 × 角色唯一矩阵」与硬约束文字条款为准。

```mermaid
flowchart LR
    D["草稿"] -->|"Admin 排期"| T["待办"]
    T -->|"开发 Agent：CAS 原子领单"| P["进行中"]
    P -->|"开发 Agent：PR squash merge + 删分支"| R["待发布"]
    P -->|"开发 Agent：autoExecute=false 或需人工决策，评论首行写 [需要回复]"| W["待回复"]
    W -->|"Admin 答复后开发 Agent 接手"| P
    R -->|"Release Agent：部署 + /api/health ok，不做功能测试 / 线上校验"| G["待测试"]
    G -->|"测试 Agent：正式环境验证通过，补 Test Evidence"| V["待验收"]
    G -->|"测试 Agent：验证不通过，写 [需要回复] + 失败证据并 @修复 Agent"| W
    V -->|"Admin 人工验收"| C["已关闭"]
    A["架构评审 Agent（旁路）"] -.->|"每日评审近 24h commit / PR + 静态门禁，出 P0–P3 报告；不改工单状态"| P
```

**8 状态 × 角色唯一矩阵**（本节为状态与职责的唯一事实源；中文状态名为评论唯一写法）：

| # | 中文名 | 英文列 / Category | 进入条件 | 谁推进 | 谁禁止动 | 完成口径 |
|---|---|---|---|---|---|---|
| 1 | 草稿 | `Draft` / `Draft` | 需求记录 | Admin 排期 | Agent | 否 |
| 2 | 待办 | `Todo` / `Todo` | 已排期 | 开发 Agent CAS 领单 | — | 否 |
| 3 | 进行中 | `In Progress` / `InProgress` | 开发 Agent 原子领取 | 开发 Agent | 其他 Agent 抢单 | 否 |
| 4 | 待回复 | `Waiting Reply` / `WaitingReply` | 需人工答复 / `autoExecute=false` / 测试不通过 | Admin 答复、修复 Agent 接手 | 用 `待发布`/`待验收` 代替提问 | 否，计入 `OpenIssueCount`，不参与超期自动回退 |
| 5 | 待发布 | `Pending Release` / `PendingRelease` | PR squash merge + 删分支 | Release Agent 部署后推进 | 开发 Agent 部署/认领、TestAgent 改列 | 否，计入 `OpenIssueCount` |
| 6 | 待测试 | `Testing` / `Testing` | Release Agent 部署 + `/api/health` ok | TestAgent 正式环境验证 | Release Agent 做功能校验、开发 Agent 抢单 | 否，计入 `OpenIssueCount` |
| 7 | 待验收 | `Pending Verification` / `PendingReview` | TestAgent 验证通过 | Admin 人工关闭 | Agent 自行改 `已关闭` | **是** |
| 8 | 已关闭 | `Closed` / `Closed` | Admin 验收通过 | — | Agent 自行关闭 | **是** |

> 旧列名 `To Do` / `Done` / `Pending Review` 在 MCP 与前端按对应新列兼容解析；`PendingReview` 是待验收的历史 Category 值。**列前置**：每个项目必须配置 `Testing` 列并排在 `Pending Release` 与 `Pending Verification` 之间（见 `docs/rules/test-agent.md`）。
>
> 执行细则见 `docs/rules/`，**执行以本矩阵与下列硬约束为准**；上方速览图仅作导读，与矩阵或文字条款冲突时一律以矩阵与文字条款为准。

**状态更新硬约束**：
- 状态变更一律用 MCP `move_issue`（禁止 `PUT /api/issues/<id>` 直改列），且**每次变更必须同时追加一条 comment 说明理由与当前策略**；评论作者必须为 Agent（`agent@sso.com`）。
- **评论里的状态流转一律写中文状态名**（`草稿`/`待办`/`进行中`/`待回复`/`待发布`/`待测试`/`待验收`/`已关闭`），禁止写英文列名（AP-204 三次打回）；收尾置 `待验收` 的 comment 结尾统一写「待人工验收」。
- **禁止自己改成 `已关闭`**；禁止先写 comment 或先置状态、之后才部署/改代码（§0.2 顺序铁律）。
- **三段交棒不可颠倒、不可越界**：开发 Agent 到 PR 合并置 `待发布` 为止；Release Agent 部署 + `/api/health` ok 后推 `待测试`（**不做功能测试 / 线上校验**）；TestAgent 在正式环境验证，通过置 `待验收`，不通过置 `待回复` 并写 `[需要回复]` + 失败证据（**不得退回 `进行中`，不得置 `待验收`**）。架构评审 Agent 为旁路角色，每日评审近 24h commit/PR + 静态门禁出 P0–P3 报告，试运行阶段不改工单状态。

### 0.1.1 GitHub 操作一律走 API 通道（AP-195，强制非交互式）
**硬约束**：凡 API 能完成的 GitHub 操作一律用 API，禁止依赖弹窗或等待人工输入；凭据弹窗被取消 / `git pull` 超时不得直接放弃整轮，改用 API 通道完成同等操作。端点对照、bash 示例与 LF 归一做法见 `docs/rules/github-api-cookbook.md`。

### 0.1.2 处理工单期间每 5 秒检查变更（AP-285）
**硬约束**：处理期间必须每 5 秒用 MCP `get_issue` 对比快照（评论、标题、description、相关工单、`autoExecute`、状态列、负责人、优先级、类型、迭代、故事点、截止日期、附件）；发现变化立即按最新信息调整，**agent 不得修改 description**；此为只读轮询，不得借轮询刷评论。细则见 `docs/rules/dev-agent.md`。

### 0.1.2.1 依赖工单优先（AP-324）
**硬约束**：存在未完成依赖工单（未到 `待测试`/`待验收`/`已关闭`）时，先原子领取并完成依赖，再继续主工单；依赖需人工决策时按 `待回复` 等待，不得绕过。细则见 `docs/rules/dev-agent.md`。

### 0.1.3 批次发布（Release Train，AP-298，仅 Release Agent 执行）
**硬约束**：只有 Release Agent 部署、登记 Release 日志、建 Release 工单、把批次内 issue 由 `待发布` → `待测试`；开发 Agent 一律不部署、不建 Release 工单、不写「已部署/已上线」。触发条件（队列 ≥3 / 最早等待 ≥30 分钟 / 工作日 11:00·15:00·18:00 / Admin 要求或 hotfix·P0）、单批上限 8、发布互斥、Release 工单规范、失败回滚与 hotfix 单发细则见 `docs/rules/release-agent.md`。

### 0.1.4 多 Agent 并发处理（AP-313 / AP-384）
**硬约束**：所有开发 Agent 使用统一提示词（`docs/AP-313-multi-agent-concurrency-prompt.md` §2，只替换 `{{AGENT_NAME}}` / `{{AGENT_TYPE}}`）；**原子 CAS 领单 `move_issue(columnId=15, expectedFromColumnId=14)`（或 AP-384 MCP `claim_issue` 一次完成「排除冲突 + CAS + 心跳」）成功才算拥有**，冲突立即换单；领取前 `list_agents` 排除他人 `working` 且 `currentIssueKey` 相同的工单；建分支前检查远端分支占用；处理中每 5 秒复核，被移出 `进行中` 立即停止；每次写操作前复核持有权，收尾用 `expectedFromColumnId=15` CAS；心跳每 ≤5 分钟一次，`currentTask` 中「批次发布中」「hotfix 部署」字样只属于 Release Agent；冲突以看板为准。细则见 `docs/rules/dev-agent.md`。

### 0.1.5 发布职责交接：开发 Agent 到 PR 合并为止
**硬约束**：开发 Agent 必须做「建分支 → PR → squash merge → 删分支 → 置 `待发布` → comment 附 PR 链接与『已并入待发布队列，交由 Release Agent 发布』」；禁止执行 `deploy/deploy.sh`、登记 Release 日志、建/改 Release 工单、把 `待发布` 改到 `待测试`/`待验收`、以「已部署/已上线」措辞写 comment、在心跳里声明「批次发布中」。`hotfix` 同样先置 `待发布` 交 Release Agent 立即单发。依赖工单「上线」以 Release Agent 推到 `待测试` 为准。

### 0.1.6 正式环境验证：TestAgent 接手「待测试」（AP-363）
**硬约束**：TestAgent 轮询 `待测试`，**不移动工单、先用 `heartbeat(working, currentIssueKey=...)` + 评论 `[TestAgent] 开始验证 …` 占位**，只读验证（不写业务代码、不改 description、不合并 PR、不部署）；通过则 `待验收` 并补证据评论，不通过则 `待回复`（首行 `[TestAgent] 状态：待测试 → 待回复（验证未通过）`、次行 `[需要回复]` 并 @ 修复 Agent），结尾统一「待人工验收」。验证互斥细则与评论模板见 `docs/rules/test-agent.md`。

### 0.2 每次改动必须同步到看板（Track）
**硬约束**：顺序铁律见 §0.1「三段交棒」；**禁止先补 comment 或先置状态、之后再部署/改代码**，部署 comment 时间必须是 `/api/health` ok 后的真实时间；同一需求的后续调整只在原 issue 追加 comment，不新建 issue；**description 只写需求、只在创建时写一次，最高优先级禁止任何 agent/脚本/seed 覆盖用户填写的 description**；「影响范围」只写功能层面，不写代码文件。多行 comment 格式、中文状态名、裸 URL/分支链接、UTF-8 编码、UI Test Evidence 细则见 `docs/rules/comment-and-evidence.md`。

### 0.2.1 性能优化类工单必须附优化前后对比报告（AP-318）
**硬约束**：收尾 comment（或 `[需要回复]` comment）必须附同口径优化前后 avg/p95/max、CPU 与逻辑读对比及测量环境/样本量/方法，**否则不得置 `待发布`/`待验收`**；禁止用 `WITH (INDEX(...))` 掩盖回归。细则见 `docs/rules/dev-agent.md`。

### 0.3 自动 UI 测试与 Test Evidence（强制）
**硬约束**：凡涉及前端、页面、交互、路由、样式或登录/SSO 跳转的改动，必须用浏览器自动化（推荐 Playwright）在**部署后针对线上地址**跑端到端用例与回归，并运行 `npm run typecheck`、`npm run build`、`npm test`、`dotnet test`（如适用）；真实渲染截图必须上传为 issue 附件并在 comment 中用 `<img src="/api/attachments/<id>/download">` 内嵌，附可复现测试流程。未通过或未附 evidence **禁止置 `待测试`/`待验收`**，禁止写「已上线/校验通过」。细则见 `docs/rules/comment-and-evidence.md`。

### 0.4 与 Agent Pilot 平台交互必须走 MCP（AP-189 起强制）
**硬约束**：Agent 对看板 / issue / comment 的一切读写一律通过 MCP，**禁止手写 REST 拼 body 操作 `/api/issues`、`/api/comments`**（附件上传除外）。
- **端点**：`POST https://117.62.207.234:8482/api/mcp`（Streamable HTTP，JSON-RPC 2.0）；说明页 <https://117.62.207.234:8482/settings?tab=mcp>；认证 `Authorization: Bearer <accessToken>`，comment 作者须为 Agent 账号。
- **握手顺序**：`initialize` → `notifications/initialized`（202）→ `tools/list` → `tools/call`；未实现 `resources/*`、`prompts/*`（-32601），不要依赖。
- **全部 34 个业务工具**（与 `McpService` 的 `tools/list` 一致，AP-378 补齐此前未记载的 10 个，AP-384 新增 8 个 Agent 配置与原子领取工具）：
  - 身份与项目：`whoami`、`list_projects`、`get_project`、`get_board`（列 id）、`list_sprints`、`get_dashboard`
  - 工单与评论：`get_issue`、`list_issues`、`create_issue`、`update_issue`、`move_issue`（含 `expectedFromColumnId` CAS）、`add_comment`、`list_comments`、`list_issue_history`
  - 相关工单：`list_related`、`add_related`、`remove_related`（AP-360 依赖方向）
  - Agent 协作：`register_agent`、`heartbeat`、`report_agent_status`、`check_agent_heartbeat`、`list_agents`、`report_agent_activity`、`list_agent_activities`、`list_agent_commands`、`ack_agent_command`
  - Agent 配置与防重复领取（AP-384）：`get_agent_config` / `list_agent_configs` 获取显示名称、项目角色与生效提示词（专属提示词优先，否则继承角色默认提示词），Agent 自动据此执行任务；`create_agent` / `update_agent` / `duplicate_agent` 配置、修改或复制 Agent；`list_agent_role_prompts` / `save_agent_role_prompt` 维护角色默认提示词；`claim_issue` 先排除其他 `working` 且 `currentIssueKey` 相同的 Agent，再以 CAS 移入「进行中」并上报心跳，避免重复领取同一工单。
- **收尾校验**：`move_issue` 后须 `get_issue` / `list_comments` 读回，校验状态与评论正文无 `????` 乱码、真实换行未被压平。
- **例外**：截图附件上传用 `POST /api/issues/<IssueId>/attachments`（multipart），返回的附件 id 在 comment 中内嵌。

## 1. 项目概览

Agent Pilot：自建轻量项目与问题追踪系统，包含看板、issue、comment、SSO 登录。后端 .NET 10 + SQL Server (MSSQL)，前端 React/Vite/TypeScript。

- 仓库：`https://github.com/188867052/agent-pilot`；线上：<https://117.62.207.234:8482>（systemd 服务）。
- 关联项目：`D:\repos\sso`（统一身份认证，端口 8083）、`D:\repos\quant`、`D:\repos\workspace`。
- **RELEASE 项目**：所有项目的 Release 工单统一归属这里（<https://117.62.207.234:8482/RELEASE/board>），由 Release Agent 创建与关闭（§0.1.3）。
- issue 详情页 URL 格式 `/p/issues/<KEY>-<项目内序号>`（如 `/p/issues/AP-3`），序号是**项目内序号**，不是数据库全局 id；旧格式 `/p/AP/issues/<id>` 已废弃。

## 评论身份标记（AP-131）

- 任何 agent 追加 comment 时，**正文开头必须标注自身身份**（方括号，如 `[TRAE]`、`[Work Buddy]`），可与状态说明同写：`[TRAE] 状态：待办 → 进行中…`（中文状态名）；同一 agent 在同一 issue 的后续 comment 保持同一标记；人工账号无需标记。

## Agent 处理日志（AP-220）

- 每次处理工单必须通过 MCP `report_agent_activity` 登记：`projectName`、`agentName`、`startedAt` / `finishedAt`（ISO 8601）、`issueKey`、`summary`。可在 `/settings?tab=agents` 或 MCP `list_agent_activities` 查询。

## Agent 心跳上报（AP-281）

- **运行期间必须每 5 分钟通过 MCP `heartbeat` 上报一次**（`name` 必填；`status` 取 `working` / `idle` / `stopped`；处理中带 `currentIssueKey` + `currentTask`，首次 `working` 可带 `startedAt`），`report_agent_status` 语义相同。开始处理立即报 `working`，长任务每完成一步或距上次接近 5 分钟补报，**不得连续超过 5 分钟无心跳**；空闲报 `idle`，下线报 `stopped`。超过 5 分钟视为超时（离线），用 `check_agent_heartbeat` 检测（不传 `name` 查全部）。也可走 REST：`POST /api/agents/heartbeat`、`GET /api/agents/heartbeat-check?name=<Agent 名称>`。
- **项目角色（AP-364）**：`agentType` 为项目角色，取值 `架构评审 Agent` / `Release Agent` / `开发 Agent` / `测试 Agent`；旧值 `WorkBuddy` / `General` / `AI` / `千问Go` / `Cloud` 归一为 `开发 Agent`，其余非法值拒绝；状态页「项目角色」列展示，角色字典可在「配置项目角色」维护（全局界面配置 `agent-roles`）。

## 附卷索引与加载约定

规则清单与 sha256 见 `docs/rules/index.json`（版本 `1.0.0`）：

| 附卷 | 对应原章节 | 主要读者 |
|---|---|---|
| `docs/rules/dev-agent.md` | `0.1.1`、`0.1.2`、`0.1.2.1`、`0.1.4`、`0.2.1` | 开发 Agent |
| `docs/rules/release-agent.md` | `0.1.3` | Release Agent |
| `docs/rules/test-agent.md` | `0.1.6`（细项） | 测试 Agent |
| `docs/rules/comment-and-evidence.md` | `0.2`、`0.3` | 所有 Agent |
| `docs/rules/github-api-cookbook.md` | `0.1.1`（操作） | 所有 Agent |
| `docs/rules/migration-map.md` | 旧条款 → 新位置映射 | 人工审阅 |
