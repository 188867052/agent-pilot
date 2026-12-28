# AP-244 调研：多 Agent 并发处理 issue 的防抢机制、剩余竞态与死锁风险

> 代码基线：`188867052/agent-pilot` `main` @ `47c54df`（2026-12-26 12:09 +08）。文中行号基于该提交，后续改动可能偏移。
> 实测对象：本工单 AP-244 自身（线上天翼云实例，`https://117.62.207.234:8482/api/mcp`，身份 `agent@sso.com`）。

## 0. 结论摘要

1. **能，但只在「领取」这一个动作上有服务端保证。** AP-213 已实现 `move_issue` 条件移动（CAS）：`expectedFrom` / `expectedFromColumnId` 命中「当前仍在期望列」才执行单条 `UPDATE … WHERE Id=@id AND ColumnId=@expected`。所有 Agent 都按规范带 `expectedFrom=Todo` 领取时，多个 Agent 可并行处理**不同**工单，抢**同一**工单只有一个成功，其余收到 `isError=true` 的冲突提示。本轮用两个独立 MCP 会话并发抢 AP-244 实测：1 个成功、1 个冲突（见 §6）。
2. **当前不是端到端互斥，仍有多种情况会让同一 issue 被同时处理。** 根因：CAS 是**可选参数**且只覆盖 `move_issue` 一条路径；`update_issue` 仍可无条件改列且是旧快照回写；领取（移列）与声明（评论）是两次调用、不原子；领取后没有 owner/租约，任何 Agent 都能继续操作该单；超时自动回退（默认 3 小时）会把仍在处理的长任务刷回「待办」供他人再次领取。
3. **数据库层面，CAS 本身不会死锁**：两条并发条件 `UPDATE` 只会在同一行上短暂排队，后到者重判谓词后 `rows=0`，不存在循环等待。真正的风险是**业务层「双处理」引发的活锁/冲突**（同名分支 push 被拒、重复 PR、双方来回搬状态、重复评论/部署）；另外 `update_issue` 的「读-改-写」无并发令牌，会丢失更新，多语句事务在 MSSQL 下理论上存在死锁/锁等待，且当前未启用 `EnableRetryOnFailure`。
4. **建议**：若目标只是「不抢到同一单」，强制所有 Agent 用 `move_issue(expectedFrom)` 领取即可（现有能力已够，已实测）。若要保证「处理期间独占、可恢复」，需服务端补：`update_issue` 禁止改列或纳入 CAS → `update_issue` 乐观并发（版本/时间戳）→ 原子 `claim_issue` 或租约字段（`ClaimedBy` / `ClaimLeaseUntilUtc`），并让自动回退依据租约而非 `UpdatedAtUtc`。

## 1. 现状机制（代码事实）

| 环节 | 现状 | 代码位置（main） |
| --- | --- | --- |
| 条件移动（CAS） | `MoveIssueRequest.ExpectedFromColumnId` 非空时走 `ExecuteUpdateAsync`，`WHERE Id AND ColumnId=期望列`；`rows==0` 抛冲突，文案带当前列与负责人 | `backend/api/Services/IssueService.cs` L478–528（SQL 在 L502–508，冲突在 L510–524） |
| 非条件移动 | 不传 `expectedFrom` 时仍是「读出实体 → 改 `ColumnId/Rank` → `SaveChangesAsync`」，**任何人、任何次数都成功**，后写覆盖 | `IssueService.cs` L531–539 |
| 缓存 | 条件移动绕过 `SaveChanges`，手动 `BumpScopesAsync(proj:<key>)`；MCP 读缓存 TTL 8s，写后版本失效 | `IssueService.cs` L526–527；`McpService.cs` L41、L48 |
| MCP 暴露 | `move_issue` 的 `expectedFrom` / `expectedFromColumnId` 为**可选**，工具描述是「建议」传，不是必填 | `backend/api/Services/McpService.cs` L412–431、L758–766 |
| `update_issue` | 独立路径：先读当前详情再拼 `UpdateIssueRequest`，**没有 `expectedFrom`/版本参数**；`columnId` 可直接传，且未传的列沿用读到的快照 | `McpService.cs` L354–383（`columnId` 合并 L364）；`IssueService.cs` L230–341 |
| `UpdateAsync` 改列 | `if (effectiveColumnId != issue.ColumnId)` 直接赋 `ColumnId` 后 `SaveChangesAsync`，无任何当前列校验 | `IssueService.cs` L321–328、L334 |
| 并发令牌 | `Issue` 实体无 `RowVersion`/`Version`/`IsConcurrencyToken`，全库写路径只有 `WHERE Id=…`；`UseSqlServer` 未配 `EnableRetryOnFailure` | `backend/api/Models/Issue.cs`；`backend/api/Data/AppDbContext.cs`；`Program.Services.cs` L43 |
| 超时自动回退 | 后台每分钟扫描 `In Progress` 且 `UpdatedAtUtc < now-3h` 的工单，整批移回 `Todo` 并写自动评论；默认启用、阈值 3h，**不检查任何认领人/租约** | `StaleIssueAutomationWorker.cs` L13、L21；`StaleIssueAutomationService.cs` L18、L148–151、L181、L260–261 |
| 活跃度口径 | `UpdatedAtUtc` 由 issue 字段更新、`add_comment`、附件更新刷新；`report_agent_activity` 只写日志，不刷新 issue 的 `UpdatedAtUtc` | `backend/api/Services/CommentService.cs` L48、L81、L138 |
| Agent 身份 | 平台统一使用 Agent 账号（`agent@sso.com`）令牌，服务端无「哪个 Agent 认领」字段；多 Agent 身份只靠评论开头的 `[Work Buddy]` / `[千问Go-3号]` 等文本标记区分 | `whoami` 返回 `agent@sso.com`；`instruction.md` 评论身份标记一节 |

## 2. 什么情况下会同时处理同一个 issue

| # | 场景 | 触发链路 | 现状结果 |
| --- | --- | --- | --- |
| S1 | 所有 Agent 都用 `move_issue(expectedFrom=Todo)` 领同一单 | A、B 同时 CAS `Todo → In Progress` | **安全**：一条成功，另一条 `rows=0` 冲突（isError），不产生第二次移动（本轮实测） |
| S2 | 有 Agent 不带 `expectedFrom`（旧脚本、旧版提示词、手写 MCP 调用） | A 带 CAS 成功；B 不带 CAS 调 `move_issue` 或重复调用 | B 也返回成功，双领；若 B 是 `In Progress → In Progress` 也会覆盖 rank/更新时间 |
| S3 | 用 `update_issue(columnId=15)` 领取 | 两个 Agent 都走 `update_issue` 改列 | 无 CAS，双领；且 `UpdateAsync` 直接改列，能绕过 `move_issue` 的冲突保护 |
| S4 | `update_issue` 旧快照回写「撤销」别人的领取 | B 先读到 AP-X 在 `Todo`；A 随后 CAS 领到 `In Progress`；B 再调 `update_issue(title=…)`（未传 columnId，快照里仍是 `Todo`） | B 的 `UpdateIssueRequest.ColumnId=Todo` 与当前 `In Progress` 不等，`UpdateAsync` 把列写回 `Todo`；于是 C 又能从 `Todo` 领取，A 与 C 同时处理同一单；即使 B 本意只改标题 |
| S5 | 领取是两步、非原子 | A `move_issue` 成功后在 `add_comment` 前崩溃/超时 | 工单已在 `In Progress` 但没有领取记录；3h 无更新被自动刷回 `Todo`，B 接手；A 恢复后继续执行 → 双处理 |
| S6 | 长任务超过 3 小时没有任何 issue 写操作 | A 在跑构建/部署/e2e/长调研，期间只调 `report_agent_activity` 或什么都不写 | 自动回退任务把工单从 `进行中` 刷回 `待办`，B 按 `Todo` 领取；A 仍在处理。只有 `add_comment`/`update_issue` 等会刷新 `UpdatedAtUtc`，且完全靠 Agent 自觉 |
| S7 | 领取后无 owner 约束，其他 Agent 继续操作同一单 | A 已领取；B 的巡检/恢复逻辑也会扫描 `In Progress`，或人工把卡拖回/拖到别的列 | `move_issue(expectedFrom=In Progress)`、`update_issue`、`add_comment` 对任何 Agent 都放行，CAS 不校验「是不是你领的」；A、B 可同时修改/推进同一单 |
| S8 | 人工或自动任务把 `进行中` 刷回 `待办` | 管理员重开、超时回退（历史上 AP-213、AP-219 都发生过自动回退后再处理） | 若原处理者 A 仍在执行，新 Agent B 从 `待办` 正常领取 → 双处理 |
| S9 | 同一 Agent 的并发会话/重入 | 定时任务上一轮未结束下一轮触发、同机启动多个 worker；两者都在 A 尚未 `move` 的窗口读到同一单 | 都走 CAS 时只有一个成功（安全，另一个多一次失败调用）；任一走 S2/S3 路径则双领。服务端没有「按 Agent 的处理锁」 |
| S10 | 8s 读缓存造成「看起来还在待办」 | A 领取后 8s 内，B 的 `list_issues`/`get_board` 仍可能命中旧缓存看到 `Todo` | 缓存只影响「看到什么」，DB CAS 仍是最终裁决：B 若用 CAS 只多一次冲突；B 若不带 CAS/走 `update_issue` 则双领 |

结论：**S1 是唯一天然安全的路径**。S2–S10 都不需要「服务端出 bug」就能发生，只要有一个 Agent 没按最新规范走、或任务时间长于 3h、或有人工/自动任务动了状态。

## 3. 「死锁」与并发故障分析

### 3.1 数据库死锁：CAS 本身不会

- 条件移动是一条 `UPDATE Issues SET … WHERE Id=@id AND ColumnId=@expected`。两个事务抢同一行时，后到者在行锁上等待；前者提交后，后者在 READ COMMITTED 下重新判断谓词，发现 `ColumnId` 已变 → `rows=0` → 返回冲突。只有「排队等待」，没有「各自持有一把锁再等对方的锁」，**不构成死锁**。本轮实测两个并发请求 87ms / 91ms 内分别拿到成功与冲突。
- 非条件路径与 `update_issue` 的读-改-写也没有显式事务交叉持锁，但会产生**丢失更新**（last write wins），两个 Agent 都以为自己写成功。
- 可能引入真正锁竞争的是批量写：超时自动回退在一次 `SaveChangesAsync` 里把当轮所有超时工单（可跨项目）一起更新并插入评论/历史，事务提交前持有这些行的排他锁；若同时有 Agent 在多张工单上做多语句更新（`UpdateAsync`：更新 `Issues` + 插入 `IssueHistories`），MSSQL 存在死锁（错误 1205）或长等待的理论可能。当前 `UseSqlServer(...)`（`Program.Services.cs` L43）未启用 `EnableRetryOnFailure`，一旦发生会直接以请求失败形式返回，需要 Agent 自行重试。

### 3.2 业务「死锁」/活锁：双处理之后的真实表现

用户问的「同时做一个 issue 导致死锁」在业务上通常不是数据库 1205，而是两个 Agent 同时处理同一单后的互相卡住：

1. **Git 层互卡**：两个 Agent 都按规范建同名分支 `AP-<编号>`（`instruction.md` 0.1 要求分支名必须是 issue 编号）。先 push 者成功，后 push 者被 `non-fast-forward` 拒绝；若后到者 `fetch/rebase` 后继续，就会把两份不同实现混进同一分支；若建了两个 PR，又违反「一个 issue 只有一个 PR」。谁也不敢 merge，等人工裁决 → 事实上的死锁。
2. **状态拉锯（活锁）**：A 认为自己在处理，把卡放在 `进行中`；B 超时回退或旧快照回写把它弄回 `待办`/再次移入 `进行中`；A 完成部署后置 `已完成`，B 稍后又按自己的旧快照改回 `进行中`。工单在列之间来回跳，两边都「按流程执行」但永远收不了尾。
3. **重复副作用**：同一单被部署两次、评论声明与收尾评论各两份、Agent 处理日志重复、验收证据对应两份不同实现；人工无法判断哪份是线上真实版本。
4. **等待对方释放不存在的锁**：Agent 侧若用「看板状态/评论」模拟互斥（如「看到 `进行中` 就认为别人持有，等它变 `已完成`」），一旦持有者崩溃/被回退，就变成永久等待；服务端没有lease/通知机制来打破这种等待。

## 4. 直接回答：可以多个 Agent 同时处理吗？

- **同时处理不同 issue：可以。** 每个 Agent 各自对目标单执行 `move_issue(columnId=15, expectedFrom=Todo)`，CAS 只锁各自那一行，互不影响；即使都从同一份 `list_issues(Todo)` 快照里选单，也只会有一个 Agent 拿到某一单，其余收到冲突后改选下一单。
- **同时抢同一 issue 不被双领：按规范可以，但仅限「领取」这一步。** 前提是所有 Agent 都遵守：只用 `move_issue` 且必带 `expectedFrom`（取自己刚读到的当前列）；把冲突 `isError` 当「别人先到」立即跳过、不重试同一单；不用 `update_issue` 改 `columnId`。只要有一个调用方省略 `expectedFrom` 或走 `update_issue`/Web 拖拽，该保证即失效。
- **同一 issue 处理期间保证独占：目前不行。** 没有 owner/租约/并发令牌；`update_issue` 可回写旧状态、别人的评论/移动/超时回退都能介入，长任务超过 3h 还会被自动放回 `待办`。要做到「多个 Agent 并行且同一单永远只被一个 Agent 处理到收尾」，需要下面的加固。

## 5. 建议（按投入从小到大）

### P0 规范层（当天可执行，零代码）

1. 领取唯一入口：`move_issue` + `expectedFrom`（或 `expectedFromColumnId`），且期望列固定为 `Todo`；禁止用 `update_issue` 传 `columnId` 领取，禁止不带 `expectedFrom` 的 `move_issue`。
2. 收到冲突（`isError=true` 文本含「工单已被他人领取或移动」）立即 `get_issue` 确认并跳过，不重试同一单；重新拉取 `list_issues(columnId=14)` 选下一张。
3. 领取成功后立刻 `add_comment` 说明状态与策略；长任务每 ≤1 小时补一条进度评论（评论会刷新 `UpdatedAtUtc`），避免 3h 自动回退；`report_agent_activity` 不能代替心跳。
4. 收尾 `move_issue` 也带 `expectedFrom`（如 `expectedFrom=In Progress` 置 `Pending Release`，部署并线上校验通过后再置 `Pending Verification`），至少避免覆盖已经发生的状态变化。

### P1 服务端最小加固（建议下一张开发单）

1. **封掉 `update_issue` 改列**：`update_issue` 拒绝与当前列不同的 `columnId`（或从 schema 删除该字段），所有状态流转只能走 `move_issue`。这一步直接消除 S3/S4，改动最小。
2. **`update_issue` 并发保护**：加 `expectedUpdatedAt` / `version`（或 `Issue.Version` 并发令牌）；不一致返回 409，让 Agent 重读后重试。覆盖标题/负责人/描述等字段的丢失更新。
3. **原子领取 `claim_issue`**：一次 MCP 调用内完成「CAS 移动 + 写领取评论」（同一事务），返回 `claimId`/当前版本；任一步失败整体不生效，消除 S5 的半程状态。
4. **冲突语义统一**：MCP 层把 CAS 冲突稳定为 `isError=true`（已是）+ 结构化错误码（如 `CLAIM_CONFLICT`、当前列/当前负责人），方便 Agent 程序化判断「跳过」而不是把错误文本当成功结果。

### P2 真正独占：租约（若并行 Agent 数量继续增长）

- `Issue` 增 `ClaimedBy`（Agent 标识）、`ClaimedAtUtc`、`ClaimLeaseUntilUtc`、`ClaimToken`；`claim_issue` 原子写租约，处理中通过 `renew_claim` 续期（默认 30–60 分钟，可配置）。
- 后续 `move_issue` 收尾 / `update_issue` 关键字段可要求 `claimToken` 或校验租约持有者；其他 Agent 对未过期租约的单只能读。
- 超时自动回退改为依据「租约已过期」且 `In Progress`，不再仅看 `UpdatedAtUtc`；避免长任务被误刷回。
- 单测/集成：两个并发会话 `claim_issue` 同一单必须一成一败；租约未过期时第二方 `move_issue` 改 `已完成` 被拒；租约过期可被接管且原 token 失效。

### P3 可观测与容错

- 对 `SaveChanges` 的并发冲突/死锁（SqlException 1205/2601）统一捕获并映射为可重试错误；`UseSqlServer` 配置 `EnableRetryOnFailure`（仅对瞬时错误，注意与显式事务配合）。
- MCP 调用日志记录 `issueKey + tool + result + isError`，便于事后统计冲突率与发现未带 `expectedFrom` 的调用方。

## 6. 本轮线上实测记录（AP-244 自身领取）

- 时间：2026-12-26 13:00:15 +08 启动两个独立进程（各自登录 SSO、各自 MCP 会话），预热 `whoami` 后同一时刻并发调用：

```json
{"name": "move_issue", "arguments": {"issueKey": "AP-244", "columnId": 15, "expectedFrom": "Todo"}}
```

- 结果（2026-12-26 13:00:19.900 +08，工单 `updatedAtUtc` 同步更新）：

| 会话 | 耗时 | 原始 MCP 结果 | 说明 |
| --- | --- | --- | --- |
| A | 87 ms | 成功返回 issue 摘要（`columnId=15`、`columnName=In Progress`） | 唯一领取成功 |
| B | 91 ms | `isError=true` 文本：「工单已被他人领取或移动：当前状态为「In Progress」，不再是期望列「Todo」（负责人：未分配），本次移动未执行。请先 get_issue 查看最新状态。」 | 未发生第二次移动 |

- 复核：13:00:30 写领取评论（id 2356）；13:01 读回 `get_issue(AP-244)` 为 `column=15 In Progress`、`autoExecute=true`、评论 1 条（无重复领取评论）；另以原始 JSON-RPC 再发一次同样的 `expectedFrom=Todo` 请求，确认返回结构 `{"content":[{"type":"text",…}],"isError":true}`（只读冲突、无写入）。
- 说明：实测只验证了 S1 安全路径；S2–S10 为代码走查结论（未在生产上制造双领/回退，以免污染工单与分支）。

## 7. 代码索引（main @ 47c54df）

| 文件 | 关键行 | 内容 |
| --- | --- | --- |
| `backend/api/Services/IssueService.cs` | L230–341 | `UpdateAsync`：无并发令牌的读-改-写；L321–328 无条件写 `ColumnId`；L334 `SaveChangesAsync` |
| 同上 | L478–528 | `MoveAsync`：L492 条件分支；L502–508 条件 `ExecuteUpdateAsync`；L510–524 `rows==0` 冲突；L526–527 手动失效项目缓存 |
| 同上 | L531–539 | 无 `expectedFrom` 的普通移动，无条件 `SaveChangesAsync` |
| `backend/api/Services/McpService.cs` | L354–383 | `update_issue`：按需拼装快照，无 `expectedFrom`/版本参数 |
| 同上 | L412–431、L758–766 | `move_issue` 解析 `expectedFrom`/`expectedFromColumnId`，schema 中为可选 |
| `backend/api/Services/CommentService.cs` | L48、L81、L138 | 评论/编辑/附件刷新 `Issue.UpdatedAtUtc` |
| `backend/api/Services/StaleIssueAutomationService.cs` | L18、L148–151、L181、L260–261 | 3h 阈值、扫描 `InProgress && UpdatedAtUtc<cutoff`、刷回 Todo，不看 owner/租约 |
| `backend/api/Services/StaleIssueAutomationWorker.cs` | L13、L21 | 后台每 60s 检查一次 |
| `backend/api/Program.Services.cs` | L43 | `UseSqlServer(...)` 未启用 `EnableRetryOnFailure` |
| `backend/api/Models/Issue.cs`、`backend/api/Data/AppDbContext.cs` | — | 无 `RowVersion`/并发令牌配置 |
