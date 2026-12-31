# 开发 Agent 规则附卷

> 配套入口 `instruction.md`；**强制规则以入口为准**，本文只放执行细节、参数与边界情况。章节号沿用原 `instruction.md` 编号，供历史工单与脚本引用定位。

## 0.1.1 GitHub 操作一律走 API 通道（细则，AP-195）

- **标准动作对照**（`{repo}` = `188867052/agent-pilot`，全部带 `-H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json"`）：

| 动作 | 方法与端点 | body |
| --- | --- | --- |
| 取 main 基线 commit | `GET /repos/{repo}/git/ref/heads/main` | — |
| 建分支 | `POST /repos/{repo}/git/refs` | `{"ref":"refs/heads/AP-<编号>","sha":"<基线 sha>"}` |
| 读旧文件 sha | `GET /repos/{repo}/contents/<path>?ref=AP-<编号>` | — |
| 改文件并提交 | `PUT /repos/{repo}/contents/<path>` | `{"message":"docs: AP-<编号> 改动说明","content":"<base64>","sha":"<旧文件 sha>","branch":"AP-<编号>"}` |
| 创建 PR | `POST /repos/{repo}/pulls` | `{"title":"docs: AP-<编号> 改动说明","head":"AP-<编号>","base":"main","body":"变更内容/验证结果"}` |
| squash merge | `PUT /repos/{repo}/pulls/<PR号>/merge` | `{"commit_title":"docs: AP-<编号> 改动说明 (#<PR号>)","merge_method":"squash"}` |
| 校验已合并 | `GET /repos/{repo}/pulls/<PR号>` | 期望 `"merged": true` |
| **合并后删分支（必做，AP-203）** | `DELETE /repos/{repo}/git/refs/heads/AP-<编号>` | 确认 `merged: true` 后立即执行，只删本工单自己的分支 |

- **多文件改动**：逐文件 `PUT /contents/<path>`（squash 后仍只留一条 commit）；需要单 commit 精细控制时用 `POST /git/blobs` → `POST /git/trees` → `POST /git/commits` → `PATCH /git/refs/heads/<branch>`。
- **本地 `git fetch` / `git push` 可用于同步**，但一旦超时或失败立即改用 API，不要反复重试慢通道；若 `git pull` 最终未取到最新 main，须在工单 comment 注明并基于本地 main 继续。
- **行尾与编码**：仓库实际存 **LF**，上传前 `open(path,'rb').read().replace(b'\r\n', b'\n')` 再 base64；保守时先 `GET /contents/<path>` 比对远端行尾。提交后复查 PR `additions/deletions`，异常立即修正重提。
- **分支删除固定顺序**：`GET /pulls/<PR号>` 确认 `merged: true` → `DELETE /git/refs/heads/<分支名>` → 本地 `git branch -d <分支名>` + `git fetch --prune` → `GET /git/ref/heads/<分支名>` 返回 404 视为完成。删除在部署与工单收尾之前完成即可；失败（分支保护、无权限）不影响收尾，但须在收尾 comment 注明未删除分支名与原因。
- **验证**：PR 页面 `Merged`、本地 `git log` 可见 merge commit、工作区干净、该 PR 分支已不存在（404）；merge 后给相关 issue 补 comment 带 PR 链接即可（**不再展示 merge commit 链接**，AP-328）。
- 完整 bash 示例见 `docs/rules/github-api-cookbook.md`。

## 0.1.2 处理工单期间每 5 秒检查变更（细则，AP-285）

- 通过 MCP `get_issue` 重新读取工单，与上一次快照对比评论（新增、修改、删除）、标题、description、相关工单、`autoExecute`、状态列、负责人、优先级、类型、迭代、故事点、截止日期及附件。
- 发现变化立即按最新信息调整策略：
  - **新增/修改 comment**：按其中要求调整；人工答复、补充信息或方案确认按 `待回复` 规则继续；叫停或需求变更立即停止当前方向。
  - **description 变化**：以最新描述为准，**agent 不得自行修改 description**（见入口 §0.2）。
  - **相关工单变化**：核对依赖关系与影响范围。
  - **`autoExecute` 变化**：变 `false` 立即停止 merge 与入队，仅保留分支与 PR；变 `true` 按完整流程继续（仍不部署）。
  - **状态列或其他字段变化**：以看板最新状态为准，不覆盖人工或其他 agent 的变更；被移出进行中、关闭或改派他人，立即停止处理。**修复 Agent 不认领 `待发布` 列**（Release Agent 队列）。
- 只读轮询，不得借轮询反复追加无意义 comment 或修改工单；仅在有实质进展、状态变更或收尾时写 comment / 改状态 / 登记处理日志。

## 0.1.2.1 依赖工单优先（细则，AP-324）

- 领取工单后检查「相关工单」中类型为 `Dependency` / 依赖的关联工单，以及描述、评论里明确提到的依赖项；若存在未完成（未到 `待测试` / `待验收` / `已关闭`，即改动尚未部署上线）的依赖，必须先原子领取并完成依赖工单，再继续主工单的实现、合并与发布。
- 依赖上线后再回到主工单；主工单的验证与线上校验须建立在依赖已上线的基础上（例：AP-318 的性能对比报告依赖 AP-321 的评论 Markdown 表格渲染）。
- 依赖需人工决策（`autoExecute=false` 或信息不足）时，按 `待回复` 说明阻塞并等待答复，不得绕过依赖强行提交或发布主工单。

## 0.1.4 多 Agent 并发处理（细则，AP-313）

- 多个 Agent 使用**完全相同**的一段提示词并发处理「待办」工单，彼此不通信、不分工，全部协调只通过看板状态（列 + 评论 + 心跳）完成；统一提示词见 `docs/AP-313-multi-agent-concurrency-prompt.md` §2，只替换 `{{AGENT_NAME}}`（唯一名称）与 `{{AGENT_TYPE}}`。
- **心跳**：启动时 `register_agent` 登记唯一名称；每 ≤5 分钟 `heartbeat`（空闲 `idle`；处理中 `working` + `currentIssueKey` + `currentTask`）。`currentTask` 中「批次发布中」「hotfix 部署」字样只属于 Release Agent 的发布互斥，修复 Agent 不得使用。
- **原子领取（CAS，强制）**：`move_issue(columnId=15, expectedFromColumnId=14)`；返回失败/冲突立即放弃并换下一张（不重试同一张、不追加评论、不报错刷屏）。领取前 `list_agents` 排除心跳 `working` 且 `currentIssueKey` 相同的工单；**禁止**抢 `进行中` / `待回复` / `待发布` / `待测试` / `待验收` 列里别人的工单。
- **占用自检**：建分支前检查 `GET /repos/188867052/agent-pilot/git/ref/heads/AP-<编号>`，200 表示他人占用 → 立即停止本单，不推送任何代码；禁止 force push、禁止改他人 PR、禁止一单多 PR。
- **处理中即时退出**：沿用 §0.1.2 每 5 秒 `get_issue` 轮询；工单被移出 `进行中`（改派、退回、关闭、他人接手）→ 立即停止：不推送、不合并、不再改状态与评论，释放本地改动、心跳回 `idle` 后重新选单。
- **每次写操作前复核持有权**：写评论 / 改列 / 合并前重新 `get_issue` 确认仍在 `进行中`；收尾移动用 `expectedFromColumnId=15` 做 CAS 保护。
- **无单可做时**：`heartbeat(idle)` 后等待 60 秒再查 `待办`，有新单立即领取（处理期间新出现的工单同样按此领取），不要停摆等人工唤醒；不要自行新建重复工单。
- **单独成列**：Release Agent 唯一允许轮询「待发布」列（§0.1.3），修复 Agent 不执行 `list_issues(columnId=<待发布列>)`；TestAgent 唯一允许轮询「待测试」列（§0.1.6），修复 Agent 不执行 `list_issues(columnId=<待测试列>)`。
- **冲突以看板为准**：任何本地快照、记忆与看板最新读取冲突时，以看板为准。

## 0.2.1 性能优化类工单必须附优化前后性能对比报告（细则，AP-318）

- 报告须包含：相同数据集与相同查询口径下的优化前/后 avg、p95、max（或执行耗时）、CPU 时间与逻辑读/数据库往返对比；注明测量环境、样本量、测量方法与可复现步骤；线上 `/settings?tab=performance` 的历史基线可作为优化前依据，但代码改动需同时提供同口径实测对比，避免仅凭线上波动下结论。
- **展示格式**：可使用成对的块级 HTML 标签（`<h3>` / `<table>` / `<thead>` / `<tbody>` / `<tr>` / `<th>` / `<td>` / `<p>` / `<strong>`）输出表格与标题，也可使用 Markdown 表格（AP-321 起看板评论已支持渲染，需含表头行与 `| --- |` 分隔行）；不得只贴未渲染的纯文本源码。
- **禁止用 `WITH (INDEX(...))` 等强制索引提示掩盖回归**：参数化 `OR` 谓词引用未包含在覆盖索引中的 `NVARCHAR(MAX)` 列时，强制覆盖索引会触发逐行键查找，逻辑读可能成倍放大；应以 `SET STATISTICS TIME/IO ON` 实测验证，让优化器按实际谓词选择索引。
