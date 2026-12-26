# AP-213 调研：在 MCP 接口层防止多个 Agent 抢同一个工单

> 状态：调研方案（未实现）。结论先行：**当前 MCP 接口没有任何服务端防抢机制**，"领取工单"完全依赖 Agent 自觉；建议在 `move_issue` 增加**条件移动（CAS）**参数，并可选新增 `claim_issue` 一步式领取原语。分片巡检（key%N）只能降低概率，不是正确性保证。

## 1. 问题现状（代码事实）

Agent 通过 MCP（`POST /api/mcp`，JSON-RPC 2.0）操作看板。多 Agent 并发巡检时，典型抢单时序：

```
Agent A: list_issues(status=To Do) → 看到 AP-X 在 To Do
Agent B: list_issues(status=To Do) → 也看到 AP-X 在 To Do
Agent A: move_issue(AP-X → In Progress) + add_comment("[A] 领取")
Agent B: move_issue(AP-X → In Progress) + add_comment("[B] 领取")   ← 双领发生
```

服务端各环节均无保护：

| 位置 | 现状 | 竞态 |
| --- | --- | --- |
| `McpService.MoveIssueAsync`（backend/api/Services/McpService.cs，tools 分发 L198） | 先 `ResolveIssueAsync` 读出工单快照，再调 `issues.MoveAsync` | 读→写之间无"当前仍在源列"校验，两个 Agent 都基于旧快照写 |
| `IssueService.MoveAsync`（backend/api/Services/IssueService.cs L408-429） | `RequireIssueAsync(track:true)` → 改 `ColumnId/Rank/UpdatedAtUtc` → `SaveChangesAsync` | 无条件 UPDATE：任何人调用都把工单移到自己指定的列，覆盖别人的移动 |
| `IssueService.UpdateAsync` / `AssignSprintAsync`（L426/L441 `SaveChangesAsync`） | 同样是"读出实体→改属性→整体保存" | `update_issue` 走 read-modify-write，后写者赢（lost update），A 刚填的负责人会被 B 的旧快照覆盖 |
| `Issue` 实体 | 无 `RowVersion`/并发令牌列；`SaveChangesAsync` 全库仅 4 处调用点，均未包事务 | EF 生成的 UPDATE 只带 `WHERE Id=...`，不带任何版本/状态前置条件 |
| `add_comment` 领取声明 | 纯追加，无任何"声明即锁定"语义 | 评论只是给人看的约定，服务端不据此拒绝第二个移动者 |

补充：原调研时数据库为 SQLite + EF Core（AP-236 已迁移至 SQL Server / MSSQL，EF Core 读写模型一致）；单写者事务只能保证不写出撕裂行，**逻辑层的"先查后改"丢失更新仍无法靠它避免**——两个 UPDATE 都成功时后一个覆盖前一个。

当前流程层的缓解手段是巡检分片：每个 Agent 只处理 `hash(issueKey) % 5 == 自己编号` 的工单。它能避免**计划内**重叠，但防不住：人工新建未分片的单、两个 Agent 分片配置写错、以及非领取类字段被并发 `update_issue` 覆盖。

## 2. 候选方案

### 方案 A：条件移动（CAS，推荐先做）

给 `move_issue` 增加可选参数 `expectedFromColumnId`（或便捷值 `expectedFrom="To Do"`，按项目列名解析为 id）。服务端把 `MoveAsync` 的落库改为**带前置条件的单条 UPDATE**：

```csharp
var rows = await db.Issues
    .Where(i => i.Id == issueId && i.ColumnId == request.ExpectedFromColumnId)
    .ExecuteUpdateAsync(s => s
        .SetProperty(i => i.ColumnId, target.Id)
        .SetProperty(i => i.Rank, newRank)
        .SetProperty(i => i.UpdatedAtUtc, DateTime.UtcNow), cancellationToken);
if (rows == 0)
    throw new McpToolException("工单已被他人领取/移动（当前列不再是期望列），本次移动未执行。请先 get_issue 查看最新状态。");
```

- 关系型数据库（MSSQL/SQLite）中 `WHERE Id AND ColumnId=期望值` 的单条 UPDATE 即可原子完成"检查+移动"，无需额外锁表（MSSQL 下由行锁保证并发更新串行）。
- 参数可选：不传时保持现行为（人工拖卡不受影响），只有 Agent 领取时传，向后兼容。
- 领取动作变成原子判定：**成功=拿到，rows=0=别人先到了**，Agent 直接跳下一单。

### 方案 B：乐观并发令牌（通用防丢失更新）

`Issue` 表加并发令牌列（MSSQL 可用内置 `rowversion`/`timestamp`，或跨库统一用自维护 `Version INTEGER NOT NULL DEFAULT 0` 并标 `[IsConcurrencyToken]`），所有写路径 `SaveChanges` 自动带 `WHERE Version=@old` 并 +1；冲突时 EF 抛 `DbUpdateConcurrencyException`，MCP 层翻译为明确报错提示重读。

- 优点：覆盖 `update_issue` 全字段，根治 read-modify-write 覆盖。
- 成本：一次迁移 + 全部写路径回归；所有 Agent 需处理"冲突→重读→重试"。

### 方案 C：一步式领取原语 `claim_issue`（可与 A 组合）

新增 MCP 工具 `claim_issue(issueKey, fromColumn="To Do", toColumn="In Progress", comment)`：服务端在**同一请求内**完成 条件移动（复用 A）+ 写领取评论，任一步失败整体不生效。消除"移了列但评论没发"或反之的半程状态；`tools/list` 描述里写明推荐 Agent 用它领取。

### 方案 D：租约字段（长任务防僵尸占用）

`ClaimedByUserId + ClaimLeaseUntilUtc` 列，领取=CAS 抢租约（默认 2h），执行中定期续期，过期自动可被他人抢回。适合处理时长不确定的自动化任务，但引入续期与回收逻辑，建议 A 落地后按需再上。

### 方案 E：流程层分片（现状，保留）

key%N 分片继续作为**负载均衡**手段保留，但文档明确它不承担互斥正确性——正确性由 A/C 保证。

## 3. 推荐落地顺序

1. **A（条件移动）**：改动最小（`MoveIssueRequest` 加一个可空 int + `IssueService.MoveAsync` 拆出条件分支 + MCP schema 与错误文案），一个 PR + 单测即可上线，立即消除双领。
2. **C（claim_issue）**：薄封装复用 A 的 CAS，把"移动+评论"合并为原子动作。
3. **B（Version 令牌）**：随下一次方便的大版本补上，覆盖 `update_issue` 字段级竞争。
4. **D（租约）**：出现"Agent 中途挂死导致工单卡 In Progress"的真实痛点后再做。

## 4. 各方案对现有 Agent 流程的影响

- A/C 需要 Agent 侧配合：领取改为传 `expectedFrom`（或调 `claim_issue`），收到"已被他人领取"错误就跳过该单继续下一单——现有 `claim_as.py` 类脚本改一行参数即可。
- 不传新参数的旧调用（包括 Web UI 拖拽、其他脚本）行为完全不变，可灰度。
- 冲突错误建议带当前状态摘要（现在在哪个列、负责人是谁），方便 Agent 决策"跳过"还是"通知人工"。

## 5. 验收口径（实现 PR 时应附）

- 单测/集成：并发两个 `move_issue(expectedFrom=To Do)` 只应一个成功、一个收到明确错误；不带 `expectedFrom` 的旧路径行为不变。
- MCP `tools/list` 描述更新，注明领取推荐用法。
- 线上双终端实测：两个 Agent 同时抢同一单，看板只出现一条领取评论、列移动只发生一次。
