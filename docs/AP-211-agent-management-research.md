# AP-211 Agent 管理模块可行性调研

## 1. 现状核查（代码事实）

- 平台内置 MCP 服务 `POST /api/mcp`（Streamable HTTP，JSON-RPC 2.0），当前工具包括 `whoami`、`list_projects`、`get_project`、`get_board`、`get_issue`、`list_issues`、`move_issue`、`add_comment`、`list_comments`、`create_issue`、`update_issue`。
- 后端已有 `StaleIssueAutomationService` / `StaleIssueAutomationWorker`（超时未更新自动回退）、`ApiLogWriter`（API 日志）、`AutomationSettings` / `AutomationRunLogs`（自动化运行记录）与 `SystemVariableService`。
- 看板上已有 AP-220「添加一个 agent 处理日志模块」（草稿）、AP-213「防止 Agent 抢同一个 ticket」调研，可与本需求合并设计。

## 2. 需求拆解与可行性

| 需求 | 能否仅靠修改 MCP 实现 | 说明 |
| --- | --- | --- |
| 查看 Agent 状态、当前处理工单、处理时长 | 可以 | 扩展 MCP 增加 `report_agent_status` / `heartbeat` / `claim_issue` / `release_issue`，新增 `Agents`、`AgentWorkLogs` 表，前端新增 Agent 状态页 |
| 页面上操作 Agent 开始/结束工作、发指令 | 部分可以 | 站点作为 MCP Server 只能被动响应；要主动让外部 Agent 启停，需要 Agent 侧提供可被调用的 HTTP/WebSocket 控制端点或桥接服务，由本站点下发指令、Agent 轮询执行并回报 |
| 千问 Go / WorkBuddy 是否有开放 API | 需 Agent 侧评估 | 两者均可作为 MCP 客户端接入 `/api/mcp`；反向控制需在各自运行时提供接口或轻量 bridge，不能由看板单方面强制启停 |
| 通过 API 调用云端 Agent | 可以，但有前提 | 服务端 `HttpClient` 可调用云端 Agent API；需集中管理 API Key、超时、配额与费用，且不应把凭据下发到前端 |

## 3. 推荐落地路径

1. **看板侧（低风险，可先做）**：
   - 新增 `Agents`（注册名、类型、状态、当前工单、最后心跳）与 `AgentWorkLogs`（工单、开始/结束时间、耗时、指令）表及迁移脚本。
   - MCP 增加 `claim_issue`（原子领取，衔接 AP-213 防抢单）、`heartbeat`、`report_agent_status`、`finish_issue`。
   - 保留 `autoExecute` 开关语义，Agent 状态上报不绕过人工验收。
2. **页面侧**：新增「Agent 管理」入口，展示在线/忙碌/空闲、当前工单与累计时长、最近指令与执行结果；派单/停止按钮写入指令表，由 Agent 轮询消费。
3. **Agent 侧**：实现统一 bridge（注册 → 心跳 → 拉取指令 → 回报结果），对接千问 Go / WorkBuddy / 云端 Agent；具体开放 API 以各自官方文档为准。

## 4. 风险与边界

- 不擅自替外部 Agent 启停进程；指令只入库，由 Agent 自行消费并确认。
- 云端 Agent 凭据只存服务端配置，不进入仓库与前端。
- 领取工单必须原子化，避免多 Agent 抢同一 ticket（与 AP-213 方案 A/C 一致）。

## 5. 结论

**可以通过扩展 MCP 接口 + 新增 Agent 状态/日志表实现「状态可见、任务与时长可追踪、工单可原子领取」。** 但「页面上直接操作 Agent 开始/结束工作、发指令」不能只靠改 MCP，需要千问 Go / WorkBuddy / 云端 Agent 侧提供反向控制接口或 bridge；建议先落地第 1、2 步，再按 Agent 运行时支持情况接入第 3 步。

> 后续管理员评论「写代码吧」，已按第 3 节第 1、2 步落地实现，详见下方第 6 节。

## 6. 实现落地（按管理员「写代码吧」评论）

已实现看板侧第 1、2 步与 MCP 工具（同一 PR）：
- 表结构：`Agents`（名称、类型、状态、当前工单/任务、处理开始时间、最后心跳）与 `AgentCommands`（开始/结束/指令的命令队列），迁移脚本 `Migrations/Tables/Agents.sql`、`AgentCommands.sql`。
- REST API：`GET/POST /api/agents`、`POST /api/agents/heartbeat`、`GET/POST /api/agents/commands`、`POST /api/agents/commands/{id}/ack`。
- MCP 新增工具：`register_agent`、`heartbeat`、`report_agent_status`、`list_agents`、`list_agent_commands`、`ack_agent_command`。
- 页面：全局设置 →「Agent 管理」，展示在线状态（工作中/空闲/离线/已停止）、当前工单与任务、实时处理时长、最后心跳与指令记录，支持在页面登记 Agent、开始/结束工作、发送指令。
- 指令只入库，由 Agent 端通过 MCP 拉取并确认（`ack_agent_command`）；`start` / `stop` 指令确认完成后更新 Agent 状态。外部 Agent 进程的启停仍由 Agent 侧 bridge 消费指令完成。
