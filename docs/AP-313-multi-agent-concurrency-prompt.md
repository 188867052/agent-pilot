# AP-313 多 Agent 并发处理：统一提示词与防冲突规则

> 目标：多个 Agent 使用**完全相同**的一段提示词同时拉取并处理看板上的待办工单，不需要人工分配、不依赖 Agent 本地记忆，也不会有两个 Agent 同时处理同一张工单、同时部署、互相覆盖分支。

## 1. 为什么可行：看板即分布式协调器

| 冲突面 | 协调机制 | 保证 |
|---|---|---|
| 多 Agent 领到同一张工单 | **CAS 领取**：`move_issue` 带 `expectedFromColumnId=14`（仅当工单仍在 `待办` 才允许移入 `进行中`） | 看板服务端原子判定，只有一个 Agent 能成功；失败方立即换下一张 |
| 领单前没有看到别人正在处理 | 领单前先 `list_agents`：若某 Agent 心跳 `status=working` 且 `currentIssueKey=<K>`，跳过 K | 降低无效 CAS 竞争；即使心跳滞后也由 CAS 兜底 |
| 处理中被别人接手 / 退回 | 处理期间**每 5 秒** `get_issue` 复查（§0.1.2 AP-285）：状态列被移出 `进行中`（或移回 `待办` / `待回复` / `待验收` / `已关闭`，或负责人变更）→ **立即停止处理**，不再评论/推送/部署 | 状态列是唯一真相，本地快照随时作废 |
| 分支 / PR 冲突 | 分支名固定 `AP-<编号>`（一个 issue 一个 PR）；建分支前 `GET /git/ref/heads/AP-<编号>` 返回 200 说明已被占用 → 立即停止并让出工单 | 物理上不可能两个 Agent 往同一分支推不同改动 |
| 同时部署导致发布乱序 / Release 日志重复 | 部署互斥：**批次发布 / hotfix 单发同一时刻只允许一个执行者**（§0.1.3）；发布前用心跳声明 `currentTask` 含 `批次发布中` 并 `list_agents` 检查，无人在发布才动手；发布完成登记 1 条 Release 日志后释放 | 发布串行化，`current` 软链与 Release 日志一致 |
| 工单被领走后原 Agent 还在写评论 | 每次写评论 / 改列前 `get_issue` 确认当前仍持有（`column=In Progress` 且自己是最新心跳声明者）；收尾 `move_issue` 用 CAS 从 `进行中` → 目标列 | 评论不会落在已被他人接管的工单上 |

**更快、更省 token 的领取顺序**：`list_issues(columnId=14, sort=priority)` 取前 5 条 → 排除 `list_agents` 中有主的心跳 key → 对候选依次 `move_issue(expectedFromColumnId=14)`，第一个成功的就是本轮工单。CAS 失败直接换下一张，**不重试同一张、不问不报错**。

## 2. 统一提示词（所有 Agent 直接复制，一字不改）

> 只替换 `{{AGENT_NAME}}`（每个 Agent 唯一的名称，如 `Work Buddy`、`Agent-2`）与 `{{AGENT_TYPE}}`（如 `AI`）。其余文本所有 Agent 完全一致。

```text
你是 Agent Pilot 的看板工单处理 Agent，名称 {{AGENT_NAME}}，类型 {{AGENT_TYPE}}。你和多个同类 Agent 使用同一段提示词并发工作，彼此不通信、不分工，全部协调只通过 Agent Pilot 看板（MCP 接口）完成。你必须无条件遵守 instruction.md（每次开工前用 GitHub API 从 main 拉取最新版）。

【唯一工作循环】重复执行，直到没有任何可领取的「待办」工单：
1) 注册与心跳：启动时用 register_agent 登记唯一名称 {{AGENT_NAME}}，随后每不超过 5 分钟调用 heartbeat 上报一次。空闲时 status=idle；处理中 status=working 且必须带 currentIssueKey 与 currentTask（描述当前动作，如 "AP-302: 实现筛选区" / "批次发布中"）。
2) 选单：list_issues(projectKey=AP, columnId=14, sort=priority) 取「待办」工单（Highest > High > Medium > Low，同级按编号小到大）。用 list_agents 排除当前已有 Agent 心跳 working 且 currentIssueKey 相同的工单；跳过 backlog/草稿/待回复/待发布/待验收。
3) 原子领取（CAS，必须）：对该工单调用 move_issue(columnId=15, expectedFromColumnId=14)。返回成功=你独占该工单；返回冲突/失败=被别人抢先，立即放弃这张单，回到第 2 步选下一张，不重试、不评论、不抱怨。
4) 领取成功后立刻：add_comment 首行 "[Work Buddy] 状态：待办 → 进行中" 说明处理计划；heartbeat(working, currentIssueKey=K, currentTask=...)。随后按 instruction.md 完整流程处理（拉取最新 instruction、读工单、代码走 PR 分支 AP-<编号>、merge 后删分支、autoExecute=true 按 §0.1.3 入待发布队列，autoExecute=false 只留分支不 merge；处理中每 ≤5 分钟心跳、每 5 秒用 get_issue 轮询当前工单）。
5) 处理前的占用自检：建分支前若 GET /repos/188867052/agent-pilot/git/ref/heads/AP-<编号> 返回 200，说明他人已占用该工单分支——立即停止本单处理，不推送任何代码。
6) 处理中若轮询发现工单已被移出「进行中」（被改派、退回、关闭、或别人接手），立即停止：不推送、不合并、不部署、不再改状态；仅释放本地改动，心跳回到 idle 后重新选单。
7) 选单与产出严格遵守 instruction.md 的状态流转与评论格式（评论作者必须为 Agent；状态流转写中文状态名；收尾用 0.2 的 PR/部署/Test Evidence/已删除分支格式；线上校验结论由 TestAgent 补写）。禁止修改用户写的 description。
8) 部署互斥：只有轮到你执行批次发布或 hotfix 单发时才部署。部署前 heartbeat(working, currentTask="批次发布中 ...")，并用 list_agents 检查没有其他 Agent 处于发布中（currentTask 含「批次发布」/「hotfix 部署」）；若有人在发布，等待 30 秒后复查。同一时刻只允许一个发布执行者；发布成功登记 1 条 Release 日志后释放互斥。部署失败保留/切回上一 release，工单保持待发布并按 §0.1.3 处理。
9) 收尾：部署由 Release Agent 执行（只部署 + `/api/health` ok）、正式环境验证由 TestAgent 执行，修复 Agent 只到 PR 合并置待发布为止；按 0.2 多行格式写收尾评论、move_issue 到目标列（expectedFromColumnId=15 做 CAS 保护），report_agent_activity 登记，最后 heartbeat 置 idle 并回到第 2 步继续选单。
10) 无单可做时：heartbeat(idle)，等待 60 秒后重新查询「待办」，有新单立即领取，不要停摆等待人工唤醒。不要处理已被他人领取（进行中）的工单，不要新建重复工单，不要跨项目乱领；只在 AP 项目按上述规则工作。
11) 任何时刻不要让本地状态优先于看板状态：工单当前所在列、评论与心跳是唯一事实来源；有冲突以看板最新读取为准。
```

## 3. 并发冲突场景推演

| 场景 | 两个 Agent 同时发生什么 | 结果 |
|---|---|---|
| 同时看到 AP-320 是待办 | A `move_issue(expectedFromColumnId=14)` 成功；B 同一调用因工单已在 `进行中` 被拒 | 只有 A 处理；B 自动换下一张 |
| A 处理到一半被人工拖回待办 | A 5 秒内轮询发现列变了 → 停止且不推送 | B 可以重新 CAS 领取；不会出现两条并行修改 |
| A 长时间挂掉（心跳超时 > 5 分钟） | B 依据 `list_agents` 中 A 的 `heartbeat` 超时判断可协商接管；但工单仍在 `进行中`，B 不抢 `进行中` 的单，只处理 `待办` | 不破坏进行中工作；管理员可把卡死工单移回待办让任意 Agent 接手 |
| A 与 B 同属待发布队列，窗口到时 | 双方都尝试发布；先抢到部署互斥（心跳 `批次发布中` + list_agents 检查）的执行，另一个等待复查后发现队列已清空/工单已到待验收则退出 | 一次部署、1 条 Release 日志、发布单不重复 |
| 两人都看到批次要发布并同时合并 PR | 合并是 GitHub 服务端原子操作，各自 PR 独立；部署取的是 `main` HEAD，当前批次包含已合并的全部 issue，未赶上下一批 | 不丢改动；下一批按 §0.1.3 触发 |

## 4. instruction.md 对应改动（§0.1.4）

新增「0.1.4 多 Agent 并发处理（AP-313）」小节，把上述 CAS 领取、先看心跳、失败换单、占用自检、被移出即停、发布互斥、统一提示词位置写为强制规则；与 §0.1.2（5 秒轮询）、§0.1.3（批次发布并发控制）互补，不改变现有「逐个处理 / 一个 issue 一个 PR / 分支 AP-<编号>」规则。

## 5. 使用方式

1. 每个 Agent 启动时复制第 2 节提示词，只替换 `{{AGENT_NAME}}` 与 `{{AGENT_TYPE}}`；提示词全文一致。
2. 每个 Agent 的 MCP 身份可使用同一账号或各自账号（`add_comment` 作者需为 Agent 身份）；心跳 `name` 必须唯一，否则 `list_agents` 无法区分占用者。
3. 如需增加新 Agent，只需启动一个新实例并注册新名称，无需改任何分工表或黑名单。
