# Agent Pilot MCP 实现优化调研报告（AP-199）

> 调研对象：`backend/api/Services/McpService.cs`、`backend/api/Controllers/McpController.cs`、`backend/api/Middleware/McpRequestProbe.cs`、`backend/api/Middleware/RequestLoggingMiddleware.cs`、`backend/api/Services/IssueService.cs`、`backend/api/Services/BoardService.cs`、`backend/api/Program.Services.cs`、`backend/tests/api.tests/McpServiceTests.cs`、`frontend/src/components/mcp-settings.tsx`
> 调研方式：逐文件通读 + 脚本化位置核验（第二轮新增，见第 4 节）。下文每条结论均标注代码位置，行号以主干 `02550ec` 为基准。
> 结论定性：现有实现作为「单端点 JSON-RPC 2.0 MCP 服务端」是**正确且可用**的——协议版本协商、通知无响应体、工具错误与协议错误分离、权限复用 REST 角色体系都做对了。优化空间集中在**性能、单一事实源、幂等、可观测性**四块，不在协议正确性上。

---

## 1. 现状速览

| 维度 | 现状 | 位置 |
| --- | --- | --- |
| 传输 | 单端点 `POST /api/mcp`，支持单条与批量；`GET`/`DELETE` 按规范返回 405 | `McpController.cs:22-81` |
| 鉴权 | 复用 REST 的 `Authorization: Bearer <JWT>`，工具执行身份即 token 用户 | `McpController.cs:16,26` |
| 协议 | 支持 `initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`；协议版本支持 3 档并按请求回显 | `McpService.cs:35,50-96,109-134` |
| 工具 | 14 个：whoami、list_projects、get_project、get_board、list_issues、get_issue、create_issue、update_issue、move_issue、add_comment、list_comments、list_sprints、get_dashboard、list_issue_history；handler 侧共 18 个 `case` 分支 | `McpService.cs:179-212,508-644` |
| 参数读取 | 只有 `GetString` / `RequireString` / `GetInt` / `GetBool` 四个手工 helper，无 schema 驱动校验 | `McpService.cs:407,414,422` |
| 错误分层 | 业务/参数错误 → `isError:true` 工具结果；协议问题 → JSON-RPC error（-32600/-32601/-32602/-32603） | `McpService.cs:154-171,98-104` |
| 会话 | 不维护 MCP session，无状态请求/响应 | `McpController.cs:79-81` |
| 观测 | 请求日志中间件把 `method` 与 `tools/call` 的工具名落到 API 日志，MCP 设置页有调用日志面板 | `RequestLoggingMiddleware.cs:48-78`、`McpRequestProbe.cs:20-53`、`mcp-settings.tsx:362-460` |
| 测试 | 12 个 `[Fact]` + 1 个 `[Theory]`，覆盖协议协商、未知方法、通知、参数缺失、业务错误、未知工具、列表分页与增改移评闭环 | `McpServiceTests.cs`（共 345 行） |

---

## 2. 问题清单与落地方案（按优先级）

### P1 — 会直接影响正确性或稳定性

**P1-1 `list_issues` 全量加载后在内存分页**
`McpService.cs:242-246`：先 `var all = await issues.QueryAsync(...)` 物化**全部**匹配结果，再 `all.Skip((page-1)*pageSize).Take(pageSize).ToList()`，`total` 取 `all.Count`。底层 `IssueService.QueryAsync`（`IssueService.cs:28-70`）本身是逐条件叠加的 `IQueryable`，但到 MCP 这一层被完整物化（`IssueService.cs:82` 的 `ToListAsync`）。Closed 列已 194 条、全站工单持续增长，单次调用开销随行数线性放大。

落地方案（**已有现成范式可直接照抄**）：同文件 `IssueService.ListHistoryAsync`（`IssueService.cs:244-280`）已经实现了标准数据库侧分页——`CountAsync`（255）取总数、`Skip/Take`（260-261）在数据库侧翻页、返回 `PagedResult<T>`（280）。给 `IssueQuery` 增加 `Page/PageSize` 两个字段，在 `QueryAsync` 内复用这段范式并返回 `PagedResult<IssueSummaryDto>`，`McpService.cs:242-246` 改为直接透传分页结果；REST 侧同步受益，属一次性收益双端。

**P1-2 工具定义与工具实现「双份手工维护」，缺参数 schema 校验**
`BuildToolDefinitions()`（`McpService.cs:508-644`）手写 14 份 JSON Schema，`ExecuteToolAsync()`（`McpService.cs:179-211`）手写 18 个 `case` 分支，两者靠人工保持同步，新增/改字段时容易漂移。
schema 声明了 `additionalProperties:false` 与 `required`（`McpService.cs:491-506`），但运行时**不做校验**：必填只由 `RequireString`（`McpService.cs:414`）逐个兜，未知字段被静默忽略。agent 把 `columnId` 写成 `collumnId` 不会报错，而是按「未传该筛选条件」执行——这类静默降级对自动化调用最危险，会把一次筛选查询变成全量查询。

落地方案：把工具收敛成一张注册表——`record ToolDef(string Name, string Description, JsonObject Schema, Func<JsonElement,int,CancellationToken,Task<object?>> Handler)`，schema 与 handler 同源注册，`tools/list` 与 `tools/call` 都从这张表生成；`tools/call` 入口按 schema 用 `JsonSerializer.Deserialize` 反序列化到每个工具强类型 args record（`JsonUnmappedMemberHandling.Disallow`），反序列化失败直接返回带字段名的 `isError`，把反馈从「什么都没发生」变成「未知参数 collumnId，可用参数：columnId / columnName」。改造完成后 `GetString/RequireString/GetInt`（407/414/422）可整体退役。

**P1-3 写操作无幂等保护，重试即重复**
`create_issue`（`McpService.cs:249`）与 `add_comment`（`McpService.cs:324`）没有任何幂等键或去重。本并行工作组多轮巡检踩到的正是这类场景：agent 侧超时重试 → 看板上出现重复工单或重复评论。

落地方案：`McpService.HandleAsync` 入口处，对写类工具（create_issue / add_comment / update_issue / move_issue）以 `(userId, toolName, clientRequestId)` 做短窗口去重——`ConcurrentDictionary` + 时间戳清理即可，60 秒窗口无需新表；`clientRequestId` 缺省时复用 JSON-RPC `id`。同时在返回体里回显服务端生成的 id，便于调用方自查是否重复。

### P2 — 影响可运维性与 agent 使用体验

**P2-1 `McpService` 无日志注入，工具内异常只留 message**
全文件无 `ILogger`（脚本核验为空）。`CallToolAsync` 的 `catch (Exception)`（`McpService.cs:167-170`）把异常转成 `工具执行失败：{Message}`，堆栈完全丢失——线上只能看到一句中文 message，无法定位。
落地方案：构造函数加 `ILogger<McpService>`（同类注入范式见 `IssueService.cs:22,25`），`catch` 处 `LogError(ex, ...)` 记完整堆栈，对外仍只回 message，不泄露内部细节。

**P2-2 调用日志缺耗时、成败与结果大小**
`McpRequestProbe.Probe` 只解析 method 与工具名（`McpRequestProbe.cs:20-53`），`RequestLoggingMiddleware` 只落 `McpMethod` / `McpTool`（`RequestLoggingMiddleware.cs:77-78`）。看不到「哪个工具慢、失败率多少、返回多大」，而这三项恰是排查 agent 卡顿最需要的。
落地方案：日志模型加 `McpElapsedMs` / `McpIsError` / `McpResponseBytes` 三列，MCP 设置页日志面板各加一列（`mcp-settings.tsx` 中 `McpCallLogs` 组件起于 362，表格容器 452，数据源 `/logs?mcp=true` 见 391、417）。

**P2-3 工具返回无大小上限，大结果直接撑爆 agent 上下文**
`ToolSuccess`（`McpService.cs:368-383`）把整个 DTO 同时序列化进 `content[0].text`（370-371）与 `structuredContent`（381），无截断——同一份数据实际写了两遍。`get_board` 走 `BoardService.GetAsync`（`BoardService.cs:16-38`）一次性返回全部列与卡片，`list_issues` 单页最大 200 条且带完整字段（`McpService.cs:244`），一次调用可能占掉 agent 大量上下文。
落地方案：在 `ToolSuccess` 设 64 KB 软上限，超限时保留结构化摘要并加 `truncated:true`；同时把 `list_issues` schema（`McpService.cs:541-555`）里已有的过滤能力写进工具 description 引导 agent 收敛结果——可用的是 `search / type / priority / columnId / sprintId / assigneeId / unassigned / backlog / sort / page / pageSize`（注意：**当前没有 `fields` 之类的字段裁剪参数**，要减负只能靠过滤与分页）。

**P2-4 错误不可分类，agent 无法判断该不该重试**
所有失败都是同一种 `isError:true` 纯文本（`ToolError`，`McpService.cs:385-392`）。参数错（不该重试）与超时/并发冲突（该重试）对调用方长得一模一样。
落地方案：`ToolError` 增加机器可读 `code`（`invalid_argument` / `not_found` / `conflict` / `transient`）与 `retryable` 布尔，中文说明继续保留。

**P2-5 批量请求无条数上限，`[RequestSizeLimit(1 MB)]` 不等于请求数上限**
控制器对数组请求直接 `foreach` 全量执行（`McpController.cs:49-62`），只受 1 MB 体积约束。约 60 字节的 `add_comment` 也能塞进上万条，等于把「一次调用」放大成上万次写库。
落地方案：批量分支入口先判 `array.GetArrayLength() > 32` 直接返回 `-32600`，与既有体积限制形成双闸门。

**P2-6 MCP 端点未挂限流策略**
全站仅登录接口有 `[EnableRateLimiting(RateLimitPolicies.Login)]`（`AuthController.cs:21`），`McpController` 无任何限流。失控 agent 的循环调用足以把 SQLite 打满。限流基建其实**已经齐备**，挂上即可，三处改动：
1. `backend/api/Infrastructure/RateLimitPolicies.cs:4` 增加 `Mcp` 策略常量；
2. `Program.Services.cs:83-98` 的 `AddRateLimiting` 里按 `RateLimitPartition` 加 fixed-window 策略（分区键取 JWT 的 userId 而非仅 IP，与实际调用方对齐）；
3. `McpController` 类上挂 `[EnableRateLimiting(RateLimitPolicies.Mcp)]`。
管道无需改动——`app.UseRateLimiter()` 已在 `Program.Pipeline.cs:28` 就位。

**P2-7 `list_comments` 无分页**
`McpService.cs:331` 直连 `CommentService.ListAsync` 返回全部评论，而同文件的 `list_issue_history`（`McpService.cs:344-350`）已有 `page/pageSize`（默认 20、上限 100）。验收轮次多的工单评论会持续变长（本次 AP-199 自身已有多条长评论）。
落地方案：与 `list_issue_history` 对齐加 `page/pageSize`，并支持「只取最近 N 条」——agent 领取校验恰恰只需要最新评论，这一项能直接降低并行工作组的巡检 token 成本。

### P3 — 规范性与体验，可择机处理

- **P3-1 工具结果缺 `outputSchema`**（脚本核验：全仓无该字段）。声明后 agent 可按 schema 消费 `structuredContent`，不必自己猜结构。
- **P3-2 长连接能力缺失**：`GET` 固定 405（`McpController.cs:76-77`），无 SSE 流、无 `Mcp-Session-Id`、`tools.listChanged` 硬编码 `false`（`McpService.cs:122-125`）。对纯 request/response 用法无碍，但建议至少在 README 或 MCP 设置页写明「本服务有意不提供推送流」，避免客户端反复试探。
- **P3-3 `McpRequestProbe` 边界无直接单测**：`MaxProbeChars=32KB`、`MaxBatchItems=16`（`McpRequestProbe.cs:15,18`）与「批量只取前 16 条」语义未见针对性用例；多方法拼接串（`McpRequestProbe.cs:91-92`）在前端是否可作为可点击筛选值也需确认。
- **P3-4 agent 专用令牌与 scope**：MCP 直接复用登录 JWT，agent 令牌权限等同人类账号全量权限。建议签发 agent 专用长效 token，可单独吊销、可限缩到「指定项目 + 工单读写」。
- **P3-5 `whoami` 每次都跑完整 `list_projects`**（`McpService.cs:215-225`），可加轻量模式或缓存。
- **P3-6 常量与文案集中化**：`ServerVersion = "1.0.0"` 手工维护（`McpService.cs:32`），`Instructions` 与 14 段工具描述分散一处，建议统一到 `McpCatalog` 常量文件，便于对照 changelog。

---

## 3. 建议实施顺序

| 波次 | 项 | 改动面 | 预估 |
| --- | --- | --- | --- |
| 第 1 波（稳定性） | P1-1 数据库分页、P2-5 批量上限、P2-6 MCP 限流 | `IssueService` + `McpService` + `McpController` + `RateLimitPolicies`/`Program.Services` | 小（P1-1 有现成分页范式，P2-6 限流基建已在） |
| 第 2 波（可观测） | P2-1 日志注入、P2-2 耗时/成败/大小三列、P3-3 探针单测 | `McpService` + 日志模型与 MCP 设置页 | 中 |
| 第 3 波（可维护性） | P1-2 工具注册表 + schema 校验、P2-4 错误分类码 | `McpService` 结构性改造，需回归 14 工具全部用例 | 中大 |
| 第 4 波（agent 体验） | P1-3 幂等、P2-3 结果截断、P2-7 评论分页、P3-1 `outputSchema`、P3-4 agent token | 跨前后端 + 认证链路 | 中 |

第 1、2 波风险低、收益直接，建议先落；第 3 波是结构性改动，务必先把 `McpServiceTests.cs`（现 12 `[Fact]` + 1 `[Theory]`）对 14 个工具的断言补全再动，避免重构引入回归。

---

## 4. 第二轮修订说明（位置核验与准确性修正）

**核验方法**：写脚本对报告引用的 30 处「文件:行号 + 关键词」做 ±6 行窗口存在性检查，并统计各文件行数、`case` 分支数、限流注册位置等硬事实。脚本对 7 处报出 MISS，逐条人工复核后确认是**脚本关键词猜测偏差**（例如 `list_comments` 对应实现体名为 `ListCommentsAsync`），行号本身有效。

**核验基线**（行数）：`McpService.cs` 647、`McpController.cs` 89、`McpRequestProbe.cs` 94、`RequestLoggingMiddleware.cs` 194、`IssueService.cs` 494、`CommentService.cs` 261、`BoardService.cs` 50、`McpServiceTests.cs` 345、`mcp-settings.tsx` 559。

**本轮修正的三处不准确表述**：
1. 首版 P2-3 建议「引导用 `fields` 精简」——脚本核验 `McpService.cs` 全文无 `fields` 参数，该建议不成立，已改为指向 schema 中真实存在的过滤与分页参数。
2. 首版引用的前端日志面板行号区间不准，已按 `mcp-settings.tsx` 实际结构修正为 `McpCallLogs`（362 起）/ 表格容器（452）/ 数据源 `/logs?mcp=true`（391、417）。
3. 首版「12 组用例」表述模糊，修正为「12 个 `[Fact]` + 1 个 `[Theory]`」；工具 handler 分支数补充为 18 个 `case`。

**本轮新增的实证支撑**：`IssueService.ListHistoryAsync`（`IssueService.cs:244-280`）与限流基建（`Program.Services.cs:83-98` + `Program.Pipeline.cs:28`）证明 P1-1、P2-6 两项无需引入新机制，属「复用现成范式」而非「新建能力」，实施成本低于首版估计。

---

## 5. 本次未做的事

- 未做性能实测（未压测 `list_issues` / `get_board` 在工单量增长后的真实耗时），P1-1 的量化影响需在测试库放大样本后测量。
- 未改动任何代码：本报告为纯文档产出，本地四项校验（typecheck/build/test/dotnet test）针对代码改动，本轮无代码变更故未重跑。
