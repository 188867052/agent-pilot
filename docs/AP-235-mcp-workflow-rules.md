# AP-235 调研：把流程规则加载到 MCP 里面

> 状态：调研方案（未实现）。结论先行：**可以，而且不需要改 Agent 侧提示词链路，推荐在现有 MCP 服务里新增只读工具 `get_workflow_rules` + 在 `initialize.instructions` 中返回规则版本与调用指引**；流程规则以仓库 `instruction.md` 为唯一事实源，同步到数据库按版本下发。这样 Agent 每次动手前通过 MCP 拉取最新规则，不再依赖本地过期的 `instruction.md` 副本（AP-204 曾因本地副本滞后三次返工）。

## 1. 问题现状（代码事实）

| 位置 | 现状 |
| --- | --- |
| `backend/api/Services/McpService.cs` `Instructions` 常量（L42-44） | `initialize` 返回的 `instructions` 是写死的两句话，只描述工具能力，不含任何流程规则 |
| `McpService.HandleAsync`（L80-89） | 只实现了 `initialize` / `ping` / `tools/list` / `tools/call`；未实现 `resources/*`、`prompts/*`，调用会返回 `-32601` |
| `BuildToolDefinitions`（L508-645） | 现有 14 个工具（whoami / list_projects / get_project / get_board / list_issues / get_issue / create_issue / update_issue / move_issue / add_comment / list_comments / list_sprints / get_dashboard / list_issue_history）全部是数据读写，没有任何读取流程规则的工具 |
| 规则载体 | 流程规则只存在于仓库根目录 `instruction.md`（约 27KB，GitHub `main` 为唯一最新版），Agent 需自行用 GitHub API 拉取；MCP 调用方（尤其新接入的 Agent）拿不到规则 |

因此现状是「规则在 MCP 之外」：Agent 要靠外部约定去 GitHub 拉取并自行解析，工具描述里也没有状态流转约束，无法保证所有接入方都按最新规范更新状态、写评论。

## 2. 目标

1. **单一事实源**：仍以仓库 `instruction.md` 为准，不另起一套规则内容，避免双写漂移。
2. **可版本化、可校验**：MCP 返回规则正文的同时返回 `version / sha256 / updatedAt`，Agent 可判断本地缓存是否过期。
3. **低改造成本**：不改变现有 14 个工具的行为，旧客户端零影响；只新增只读能力。
4. **可发现**：Agent 在 `initialize` 阶段就能知道「有流程规则、应优先通过哪个工具获取」。

## 3. 可选方案对比

### 方案 A（推荐）：新增只读工具 `get_workflow_rules`

在 `tools/list` 增加：

```json
{
  "name": "get_workflow_rules",
  "description": "获取当前生效的项目流程规则（instruction.md 最新版本，含版本号与 sha256）。开始处理工单前应先调用本工具并按其中流程执行。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "projectKey": { "type": "string", "description": "可选，项目标识（如 AP）；不传返回通用规则。" },
      "format": { "type": "string", "enum": ["markdown", "summary"], "description": "可选，返回全文或摘要，默认 markdown。" }
    }
  }
}
```

返回示例：

```json
{
  "source": "instruction.md",
  "projectKey": "AP",
  "version": "2026-12-26T02:10:00Z",
  "sha256": "…",
  "updatedAtUtc": "2026-12-26T02:10:00Z",
  "content": "# Agent Pilot 项目指令\n…"
}
```

- 优点：所有 MCP 客户端都支持 `tools/call`，兼容性最好；与 0.2 的 UTF-8 规范一致（返回 JSON 字符串，无需客户端解析 HTML）；规则可按 `projectKey` 过滤。
- 缺点：需要客户端主动调用（可在 `initialize.instructions` 里强制提示）。

**规则来源**：新增 `WorkflowRule` 表（`Id, ProjectKey, Version, Content, Sha256, IsActive, UpdatedAtUtc`）。同步方式二选一：
- 管理端定时/手动从 GitHub API 拉取 `instruction.md` 入库（服务端出站访问 `api.github.com`，不依赖 git 通道，符合 0.1.1）；
- 或在系统设置页提供「流程规则」编辑/发布入口，管理员保存即生成新版本。

MCP 服务只读当前 `IsActive=true` 的最新版本，进程内按 `sha256` 做短期缓存（参考现有 Redis 读缓存，写后失效）。

### 方案 B：MCP `resources`（`resources/list` + `resources/read`）

新增资源 `agentpilot://workflow-rules/{projectKey}`，`initialize.capabilities.resources` 声明能力。

- 优点：语义最贴合「规则/文档」类只读内容，支持 `subscribe` 变更通知的扩展空间。
- 缺点：并非所有 MCP 客户端都实现了 resources 读取（部分客户端只接 tools）；当前服务端还没实现 `resources/*`，要新增分发分支与协议测试，改造成本高于 A。

### 方案 C：把规则直接塞进 `initialize.instructions`

- 优点：一次握手即可拿到，零额外调用。
- 缺点：`instruction.md` 约 27KB，每次握手都返回会让所有客户端的初始化上下文显著膨胀；且 `initialize` 只在连接建立时调用一次，规则更新后旧连接拿不到新版本；`instructions` 是提示性文本，客户端可截断。**不建议全文塞入**，只建议放「规则摘要 + 版本号 + 请调用 get_workflow_rules」。

### 方案 D：工单级流程提示（与 A 组合）

`get_issue` 返回中增加 `workflowHints`：当前列允许的下一步、`autoExecute` 含义（true=走完合并部署、false=只留分支 PR）、收尾评论模板与 `Done` 前检查项。

- 优点：规则落到具体工单，Agent 不用在 27KB 全文里检索。
- 缺点：规则变更后需同步更新提示生成逻辑，适合作为 A 的增强，不适合单独作为规则载体。

## 4. 推荐落地顺序

1. **P0（方案 A）**：`WorkflowRule` 表 + `get_workflow_rules` 工具 + `initialize.instructions` 改为「先调用 get_workflow_rules 获取最新流程规则（含版本与 sha256）」；管理端提供从 GitHub `contents/instruction.md?ref=main` 同步的入口/后台任务。涉及文件：`McpService.cs`（`Instructions`、`BuildToolDefinitions`、`CallToolAsync`）、新增 `WorkflowRuleService`、迁移脚本、MCP 单测。
2. **P1（方案 D 轻量版）**：`get_issue` 返回 `workflowHints`（状态流转、autoExecute 语义、评论必填行）。
3. **P2（方案 B）**：如后续有客户端明确需要 resources，再补 `resources/list` / `resources/read`，复用同一 `WorkflowRuleService`。
4. **P3（可选治理）**：在 MCP 写工具入口做软校验（例如置 `Done` 前要求最近存在含 `已删除分支` 的收尾评论），把「提示性规则」升级为「服务端门禁」；需评估对历史工单与人工操作的兼容性，不纳入本期。

## 5. 风险与边界

- **MCP instructions 不是强制约束**：它只是服务端提示，客户端可能忽略；真正兜底仍需写工具校验（P3）或人工验收。
- **规则中的平台差异**：`instruction.md` 含 GitHub/部署/UI 测试等全平台流程，不同项目（AP/QH/SSO…）规则可能不同；P0 先全量下发 AP 版，表结构预留 `ProjectKey`。
- **敏感信息**：规则正文会进入 Agent 上下文，同步前需校验不含 token/密码等机密；同步接口只允许 Admin。
- **离线/失败降级**：GitHub 拉取失败时保留上一版 `IsActive` 规则并返回 `stale=true` 警示，不清空规则表。
- **不改变现有行为**：新增工具只读，不影响 `move_issue` / `add_comment` 等写工具与 REST API。

## 6. 验收口径（实现时）

- 单测：`tools/list` 含 `get_workflow_rules`；`tools/call` 返回 `version/sha256/content`；无规则时返回明确错误而非 500。
- 集成：同步一条新规则后，`get_workflow_rules` 立即返回新 `sha256`，旧缓存失效。
- 文档：`/settings?tab=mcp` 说明页补充「流程规则」工具说明与调用示例。
