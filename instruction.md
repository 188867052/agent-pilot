# Agent Pilot 项目指令

> **AI 助手必读**：修改仓库前先阅读本文。主流 AI 编码工具（Cursor / Claude Code / Codex / GitHub Copilot 等）会自动发现并加载仓库根目录指令文件。
>
> **处理任何看板工单、动手之前必须先拉取本文的最新版本**（GitHub API `GET /repos/188867052/agent-pilot/contents/instruction.md?ref=main`，见 0.1.1）：本地副本经常滞后，按旧版规范写评论、走流程会被打回（AP-204 曾因此三次返工）。

## 0. 最高优先级规则

### 0.1 代码提交必须走 Pull Request（提交代码 → 建 PR → merge，禁止直接 push 到 main）

**任何代码改动都不能直接提交到 `main`。必须走完整 PR 流程：建分支 → 提交 → push 分支 → 创建 PR → merge 到 main。**

- **分支名必须使用对应的 issue 编号**，格式为 `AP-<编号>`（例如 `AP-14`、`AP-16`），不要用 `feature/xxx` 之类的描述性名称。同一个 issue 需要多个分支时，可在编号后加简短后缀（如 `AP-16-doc`）。
- **一个 issue 只能对应一个单独的 PR，禁止把多个 issue 的改动合并进同一个 PR**（方便 track）；分支名、PR 标题与 squash merge commit title 均对应同一个 issue 编号。
- **逐个处理（AP-101）**：一次只处理一个 ticket，完整走完「代码 → 单测 → 单 PR squash merge → 置 `待发布` → issue 评论」后才开始下一个（部署由 Release Agent 接手，见 §0.1.5、§0.1.3）；PR 分支名必须与正在处理的 ticket 编号匹配（如 `AP-95`，返工/补充可用 `AP-95-doc`），严禁把多个 ticket 的代码、测试或 e2e 断言混入同一个分支或 PR。
- **优先级排序（AP-101）**：每次从看板选取下一个待处理 ticket 时，优先处理优先级高的任务（`Highest` > `High` > `Medium` > `Low`），同优先级按编号顺序。

- **PR merge 到主干后立即删除该 PR 的分支（AP-203，所有项目通用）**：任何项目（AP / QH / CLOUD / SSO / WS 等）的 PR 只要确认 `merged: true`，**紧接着就必须删掉它的 head 分支（远端 + 本地）**，不允许留下已合并的僵尸分支。固定顺序：`GET /repos/{repo}/pulls/<PR号>` 确认 `merged: true` → `DELETE /repos/{repo}/git/refs/heads/<分支名>` 删远端 → 本地 `git branch -d <分支名>` + `git fetch --prune` → 复查 `GET /repos/{repo}/git/ref/heads/<分支名>` 返回 404 视为完成。**只删本工单自己创建、且已确认合并的那个分支**；禁止批量清理分支、禁止删除未合并或他人正在使用的分支。删除动作在部署与工单收尾之前完成即可，不必等工单置 `待测试` / `待验收`；若删除失败（分支保护、无权限等），不影响本工单收尾，但须在收尾 comment 注明未删除的分支名与原因。
- **AP-233：收尾 comment 必须逐条列出本次合并后删除的分支**：每条已删除分支单独一行 `- **已删除分支**：<分支名或 PR 链接>`，多个分支逐行列出；没有删除则写 `- **已删除分支**：无`。分支名按 AP-197 写成行内代码或 git 链接，避免被自动识别为工单。

- **commit title 必须带 issue 编号**，统一格式：`<type>: AP-<编号> <简短描述>`（例如 `fix: AP-21 收尾 comment 作者改回 Agent + 幂等 seed`）。`<type>` 取 `feat` / `fix` / `chore` / `docs` / `refactor` 等；编号必须来自本仓库 issue 所对应项目的看板 issue；描述跟在编号后、简明扼要。没有对应 issue 的改动先在看板建 issue 再提交。squash merge 的 `commit_title` 同样遵守此格式。

- 仓库：`https://github.com/188867052/agent-pilot`（私有；匿名 GitHub API 返回 404，需带 token）
- 认证：**统一走 GitHub REST API 通道（非交互式）**。token 从本机凭据管理器静默读取，**必须带上 `username`**——缺少 username 时 Git Credential Manager 会弹交互窗口，非交互环境直接报 `fatal: Cannot prompt because user interactivity has been disabled`：

```bash
TOKEN=$(printf "protocol=https\nhost=github.com\nusername=188867052\n\n" \
  | GIT_TERMINAL_PROMPT=0 git credential fill | grep '^password=' | cut -d= -f2-)

# 自检：应返回 "login":"188867052"
curl -s -H "Authorization: Bearer $TOKEN" https://api.github.com/user
```

### 0.1.1 GitHub 操作一律走 API 通道（AP-195，强制非交互式）

**为什么**：本机到 `github.com` / `raw.githubusercontent.com` 的 HTTPS 直连经常超时或被 reset（2026-12-24 实测 `git pull` 连接 21 s 失败、`curl https://github.com/` 12 s 超时），而 `https://api.github.com` 稳定可达（实测 0.4–1.1 s）。**凡 API 能完成的 GitHub 操作一律用 API；禁止依赖任何会弹窗或等待人工输入的流程。**

- **禁止事项**：不带 `username` 的 `git credential fill`、让 git 自行弹账号/密码框、`gh auth login` 之类需要交互的登录流程；也**禁止**把「凭据弹窗被取消 / git 连不上 github.com」当成任务失败直接放弃整轮——应改用 API 通道完成同等操作。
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
- **本地 `git fetch` / `git push` 仍可用于同步**，但一旦超时或失败，**立即改用 API 完成同等操作**，不要反复重试同一条慢通道；若 `git pull` 最终未能取到最新 main，须在工单 comment 注明，并基于本地 main 继续。
- **上传文件内容时按二进制读取、统一成仓库存储的行尾再 base64**：仓库里实际存的是 **LF**，而 Windows 上 `core.autocrlf=true` 会让本地 checkout 变成 CRLF，直接把本地字节上传会造成整文件 diff（AP-195 实测：首次提交 `+209/-182`，归一行尾后为 `+29/-2`）。正确做法：`open(path,'rb').read().replace(b'\r\n', b'\n')` 后再 base64；需要保守时先用 `GET /contents/<path>` 取远端原内容比对行尾，确认只出现预期改动行。
- **提交后必须复查 PR 的 `additions/deletions`**（`GET /repos/{repo}/pulls/<PR号>`）：若数值远大于实际改动（如改十几行却显示几百行），几乎都是行尾或编码问题，须立即修正重提，不要带进 merge。
- 看板工单读写仍一律走 MCP（见 0.4），附件上传仍走 `POST /api/issues/<IssueId>/attachments`，这些与 GitHub API 无关。

- 标准流程（`main` 为基线）：

```bash
# 1) 同步 main（若有本地未推提交先 git push origin main）
git checkout main && git pull origin main

# 2) 建分支并提交
git checkout -b AP-<编号>
git add -A && git commit -m "feat: AP-<编号> 改动说明"

# 3) push 分支
git push -u origin AP-<编号>

# 4) 创建 PR
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  -H "Content-Type: application/json" \
  -d '{"title":"feat: AP-<编号> 改动说明","head":"AP-<编号>","base":"main","body":"变更内容/验证结果"}' \
  https://api.github.com/repos/188867052/agent-pilot/pulls

# 5) squash merge（<PR号> 为上一步返回的 number）
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  -H "Content-Type: application/json" \
  -d '{"commit_title":"feat: AP-<编号> 改动说明 (#<PR号>)","merge_method":"squash"}' \
  https://api.github.com/repos/188867052/agent-pilot/pulls/<PR号>/merge

# 6) 合并后立即删除该 PR 的分支（AP-203 必做，只删本工单自己且已确认合并的分支）
curl -X DELETE -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/188867052/agent-pilot/git/refs/heads/AP-<编号>
git checkout main && git pull origin main
git branch -d AP-<编号> && git fetch --prune
```

- 验证：PR 页面显示 `Merged`；本地 `git log` 能看到 merge commit；工作区干净；**该 PR 分支已不存在**（`GET /repos/{repo}/git/ref/heads/AP-<编号>` 返回 404）。
- 配套：merge 后给相关 issue 补 comment，带 PR 链接即可（**不再展示 merge commit 链接**，AP-328）。

**是否自动 merge / 部署，由 issue 的「自动执行」（`autoExecute`）字段决定**（给 AI agent 用的开关，默认 `true`）：

- 处理某个 issue 前先读取它的 `autoExecute`（MCP `get_issue` 返回的 `autoExecute` 字段，调用方式见 0.4）。
- `autoExecute = true`：改完代码走完整流程——建分支 → PR → squash merge → 按 0.2 多行格式补 comment → 置 `待发布`（**不部署**，部署由 Release Agent 接手，见 §0.1.5）。
- `autoExecute = false`：只建分支 + PR 把代码留在分支上，**不要 merge、不要部署、不要入队 `待发布`**；comment 注明「代码在分支 `<branch>`，等待人工决定是否合并/部署」。
- **`autoExecute = false` 的状态处理**：把工单由 `进行中` 移到 `待回复`（`Waiting Reply`），评论首行写 `[需要回复]` 并注明「代码在分支 `<branch>`，等待人工决定是否合并/部署」；人工答复后按决定继续（同意则恢复 `进行中` 完成合并并入队 `待发布`，否决则按答复收尾）。`待回复` 不算完成，也不参与超期自动回退。

**issue 工作流状态（看板列）与 agent 的职责边界**：

工作流共 8 个状态，顺序固定为 `Draft`（草稿）→ `Todo`（待办）→ `In Progress`（进行中）→ `Waiting Reply`（待回复）→ `Pending Release`（待发布）→ `Testing`（待测试）→ `Pending Verification`（待验收）→ `Closed`（已关闭）。

> **状态流转速览（按角色）**：下图仅作速览，执行以本节的文字条款与 §0.1.3 / §0.1.5 / §0.1.6 为准（CAS 领单、5 秒轮询、发布互斥、统计口径等细则均以文字为准）。

```mermaid
flowchart LR
    D["草稿 Draft"] -->|"Admin 排期"| T["待办 Todo"]
    T -->|"开发 Agent（开发1号 / 开发2号）：CAS 原子领单"| P["进行中 In Progress"]
    P -->|"开发 Agent：PR squash merge + 删分支"| R["待发布 Pending Release"]
    P -->|"开发 Agent：autoExecute=false 或需人工决策，评论首行写 [需要回复]"| W["待回复 Waiting Reply"]
    W -->|"Admin 答复 / 修复 Agent 接手"| P
    R -->|"Release Agent：批次发布或 hotfix 单发，部署 + /api/health ok（不做功能测试 / 线上校验）"| G["待测试 Testing"]
    G -->|"测试 Agent：正式环境验证通过，补线上校验 / Test Evidence，结尾待人工验收"| V["待验收 Pending Verification"]
    G -->|"测试 Agent：验证不通过，写 [测试Agent] 状态：待测试 → 待回复（验证未通过）+ [需要回复]，@修复 Agent"| W
    V -->|"Admin 人工验收"| C["已关闭 Closed"]
    A["架构评审 Agent（旁路）"] -.->|"每日评审近 24h commit / PR + 静态门禁，出 P0–P3 报告；试运行阶段不改工单状态"| P
    A -.-> R
```

| 顺序 | 英文列名（`BoardColumns.Name`） | 中文显示名 | 语义 / 进入条件 | 下一步由谁推进 |
|---|---|---|---|---|
| 1 | `Draft` | 草稿 | 需求刚记录，尚未排期 | Admin 排期 |
| 2 | `Todo` | 待办 | 已排期，等待处理 | Agent 领单 |
| 3 | `In Progress` | 进行中 | agent 正在开发 | Agent 提交 PR / 合并 |
| 4 | `Waiting Reply` | 待回复 | Agent 已暂停，等待人工答复 / 补充信息 / 方案确认（不算完成，不参与超期自动回退） | 人工在评论答复后 Agent 移回进行中 |
| 5 | `Pending Release` | 待发布 | 代码已合并（PR merged），等待发版部署到天翼云 | Release Agent 轮询此列按 §0.1.3 批次发布规则统一发版（hotfix 立即单发）；Admin 也可要求立即发版 |
| 6 | `Testing` | 待测试 | Release Agent 已把本批改动部署到正式环境（Release Agent 不做功能测试 / 线上校验），等待 TestAgent 直接在正式环境验证该 issue 是否完成（不建测试环境）；不算完成，仍计入未完成 | TestAgent 验证通过 → 待验收；验证不通过 → 待回复并评论 |
| 7 | `Pending Verification` | 待验收 | TestAgent 在正式环境验证通过，等待人工拍板 | Admin 点【关闭】 |
| 8 | `Closed` | 已关闭 | 验收通过，问题彻底完成 | — |

列的内部类别值（`Category`）为 `Draft` / `Todo` / `InProgress` / `WaitingReply` / `PendingRelease` / `Testing` / `PendingReview` / `Closed`；待验收的类别值沿用历史名 `PendingReview`（数据库只存类别值，改显示名不影响存量数据）。旧列名 `To Do` / `Done` / `Pending Review` 在 MCP 与前端仍按对应新列兼容解析。

> **列配置要求（Release / Test 交棒前置）**：每个项目都必须具备 `Testing`（待测试）列，且排布在 `Pending Release` 与 `Pending Verification` 之间。新项目初始化或列被删改时，按 REST 列管理接口 `POST /api/projects/{key}/columns`（body `{"name":"Testing","category":"Testing"}`）+ `POST /api/projects/{key}/columns/reorder` 补齐并排序（当前该账号对 FOLIO / PR 为 Member，需项目 Admin 补建）。未建列的项目无法承接 `待发布 → 待测试` 交棒。

**agent 必须按执行进度更新 issue 状态**（这是硬性要求，不要忘记）：

- **一开始处理这个 issue（动手改代码）就立刻把状态改成 `In Progress`（进行中）**。
- **PR merge 后把状态改成 `Pending Release`（待发布）**，comment 附 PR 链接（不展示 merge commit，AP-328）与「已并入待发布队列，交由 Release Agent 发布」，到此修复 Agent 的职责结束。
- **部署完成且 `/api/health` 返回 ok 后由 Release Agent 把状态改成 `Testing`（待测试）**，并按 0.2 多行格式补 comment（批次发布时由 Release Agent 以批次为单位统一推进，见 §0.1.3）；**Release Agent 只负责部署与发布登记，不做功能测试 / 线上校验**——正式环境验证统一交给 TestAgent；修复 Agent 不执行这一步，也不得代写「部署 / 已上线」。
- **TestAgent 在正式环境验证通过后把状态改成 `Pending Verification`（待验收）**，并按 0.2 多行格式补 comment（验证方式、观察结果、是否通过，见 §0.1.6）；**验证不通过则把状态改成 `Waiting Reply`（待回复）**，评论首行写 `[需要回复]` 并说明失败现象、复现步骤与证据（`@`/通知对应修复 Agent 跟进），由人工或修复 Agent 在评论答复后再继续处理；验证不通过不得置 `待验收`。
- **不要自己改成 `Closed`（已关闭）**；关闭只能由人工验收通过后操作。
- **等待人工回复用 `Waiting Reply`（待回复，AP-283）**：处理中需要人工答复 / 补充信息 / 方案确认而无法继续时，把工单移到 `待回复`，并在评论首行以 `[需要回复]` 写明问题、为什么需要人确认、需要谁回复、回复后下一步；人工回复后移回 `进行中` 继续处理。**不允许**用 `待验收` / `待发布` 代替提问；`待回复` 不算完成，也不会被超期自动回退。
- **更新状态一律用 MCP `move_issue`**（arguments 带 `issueId`、`issueKey`、`columnId`、`columnName`；目标列 id 从 MCP `get_project` / `get_board` 返回的列信息取）。禁止再用 `PUT /api/issues/<id>` 直接改列。
- **每次变更 issue 状态都必须同时追加一条 comment 说明状态变更原因与当前处理策略**（如 `待办` → `进行中` 时说明已开始处理、`autoExecute` 取值、是否只建分支不部署）；**收尾置 `Pending Verification` 的状态说明 comment 结尾统一用「待人工验收」**，不再写「Close 留待人工验收」等措辞。评论作者必须为 Agent（`agent@sso.com`）；不要只改状态不留记录。
- **【comment 里的状态流转一律写中文状态名（AP-204 三次打回）】**：评论正文描述工单状态变更时，统一使用中文状态名（`草稿` / `待办` / `进行中` / `待回复` / `待发布` / `待测试` / `待验收` / `已关闭`），例如 `状态：进行中 → 待发布`；**禁止**写英文列名（Draft / Todo / In Progress / Waiting Reply / Pending Release / Testing / Pending Verification / Closed）。看板界面已统一中文状态显示（AP-204），评论里再出现英文状态名会与页面不一致并被打回。
- 统计口径：只有 `Pending Verification`（待验收）与 `Closed`（已关闭）算「完成」（计入完成数/完成点数/迭代完成判定）；`Pending Release`（待发布）、`Testing`（待测试）与 `Waiting Reply`（待回复）**不算完成**，且仍计入 `OpenIssueCount`（前者代码尚未上线、待测试刚上线尚未验证、后者仍在等人工答复，问题实际未解决）。

### 0.1.2 处理工单期间每 5 秒检查工单变更（AP-285）

- **Agent 在领取并处理工单期间，必须每 5 秒检查一次当前工单是否发生变化**：通过 MCP `get_issue` 重新读取该工单，与上一次快照对比评论（新增、修改或删除的 comment）、标题与描述（description）、相关工单、`autoExecute`、状态列、负责人、优先级、类型、迭代、故事点、截止日期及附件等字段。
- **发现变化必须立即按最新信息重新评估并调整处理策略**：
  - **新增或修改的 comment**：及时阅读并按其中要求调整；若为人工答复、补充信息或方案确认，按 0.1 `Waiting Reply` 规则继续处理；若为叫停或需求变更，立即停止当前方向并按最新要求执行。
  - **description 变化**：以最新描述为准调整实现；**agent 不得自行修改 description**（见 0.2）。
  - **相关工单变化**：核对依赖关系与影响范围，必要时同步调整实现与验证。
  - **`autoExecute` 变化**：变为 `false` 时立即停止 merge 与入队，仅保留分支与 PR；变为 `true` 时按完整流程继续（仍不部署，部署由 Release Agent 接手）。
  - **状态列或其它字段变化**：以看板最新状态为准，不覆盖人工或其它 agent 的变更；若工单已被移出进行中、被关闭或改派他人，立即停止处理并同步最新情况。**修复 Agent 不认领 `待发布` 列**——那是 Release Agent 的队列，除人工改派外不要动它。
- **每 5 秒检查属于只读轮询**：只通过 MCP 读取并对比快照，不得借轮询反复追加无意义 comment 或修改工单；仅在有实质进展、状态变更或收尾时按规范写 comment、更新状态或登记处理日志。

### 0.1.2.1 依赖工单优先（AP-324）

- **如果有依赖项，先做依赖的 ticket**：领取工单后先检查「相关工单」中类型为「依赖」（`Dependency` / 依赖）的关联工单，以及描述、评论里明确提到的依赖项；若存在未完成（未到 `待测试` / `待验收` / `已关闭`，即改动尚未部署上线）的依赖工单，必须先原子领取并完成依赖工单，再继续当前工单的实现、合并与发布。
- 依赖工单上线后再回到主工单；主工单的验证与线上校验须建立在依赖已上线的基础上，避免主工单先于依赖发布造成功能不可用或返工（例：AP-318 的性能对比报告依赖 AP-321 的评论 Markdown 表格渲染）。
- 若依赖工单需要人工决策（`autoExecute=false` 或信息不足），按 0.1 `待回复` 规则说明依赖阻塞并等待人工答复，不得绕过依赖强行提交或发布主工单。

### 0.1.3 批次发布（Release Train，AP-298，发布由 Release Agent 执行）

调研与基线见 `docs/AP-298-release-batching-research.md`。除 hotfix 外，不再「一个 issue 合并即发布一次」，改为按队列批量发布，减少频繁重启造成的不可用窗口与发布噪声。

**职责分工（硬性）**：**只有 Release Agent 执行发布**——部署、登记 Release 日志、创建 Release 工单、把批次内 issue 由 `待发布` 推到 `待测试`。**修复 Agent 一律不部署、不登记 Release 日志、不建 Release 工单**，到 PR 合并为止（见 §0.1.5）。**Release Agent 不做任何功能测试 / 线上校验**，部署且 `/api/health` 返回 ok 即交棒；正式环境验证统一由 **TestAgent** 执行，验证通过才置 `待验收`，不通过则置 `待回复`（见 §0.1.6）。Release Agent 是专职轮询「待发布」列的独立 Agent，不处理「待办」工单、不写业务代码；TestAgent 是专职轮询「待测试」列的独立 Agent，只在正式环境做验证、不改代码。

- **入队**：PR squash merge 并删除分支后，由修复 Agent 把 issue 置 `Pending Release`（待发布），评论首行写 `状态：进行中 → 待发布`，附 PR 链接与「已并入待发布队列，交由 Release Agent 发布」（**不展示 merge commit**，AP-328）；此时**不部署、不登记 Release 日志**。看板「待发布」列即发布队列，也是修复侧交给 Release Agent 的交棒点。
- **Release Agent 轮询**：启动时 `register_agent` 登记唯一名称；循环 `list_issues(columnId=<待发布列id>, sort=...)` 读取「待发布」队列，**每 30 秒轮询一次**（距上次轮询不超过 30 秒），空闲时 `heartbeat(idle)`。发现队列满足触发条件即执行批次；无队列时保持轮询，不退出、不等人工唤醒。
- **触发条件（任一满足即发布，先到先发）**：
  - 数量阈值：`待发布` 队列 ≥ **3** 个 issue；
  - 时间阈值：队列中最早一条已等待 ≥ **30 分钟**（自合并/置待发布起算）；
  - 固定窗口：工作日（Asia/Shanghai）**11:00 / 15:00 / 18:00**，到点且队列非空；
  - 管理员评论明确要求立即发布 / 单发，或工单被管理员打开 **hotfix 开关**（`IsHotfix=true`，详见下方「紧急单发」）、P0 阻断缺陷：允许单发插队，不等待阈值。
- **单批上限 8 个 issue**：队列超过 8 条时按入队先后拆成多批。
- **批次执行**（Release Agent 执行）：对当前 `main` HEAD 执行一次 `deploy/deploy.sh` 增量发布（构建、上传、重启、健康检查流程不变）；成功后登记 **1 条** Release 日志（releaseId、包大小、起止时间、不可用时长），并创建 **1 张 Release 工单**（规范见下）；随后把批次内每个 issue 由 `待发布` → `待测试`（交棒给 TestAgent 在正式环境验证），并按 0.2 多行格式逐条补充评论：同一个 releaseId、批次号、归档大小、不可用时长、部署完成情况（`/api/health` 返回 ok）与指向本批 Release 工单的链接。功能验证不由 Release Agent 执行，评论中不得写「线上校验通过」之类结论。
- **发布互斥（只约束 Release Agent）**：同一时刻只允许一个发布执行者（批次或 hotfix 单发）。部署前 `heartbeat(working, currentTask="批次发布中 …" 或 "hotfix 部署 …")`，再 `list_agents` 确认没有其他 Agent 的 `currentTask` 含「批次发布」/「hotfix 部署」；有人在发布则等 30 秒后复查；发布完成（登记 1 条 Release 日志或失败回滚收尾）后才释放互斥。发布取的是 `main` HEAD，期间新合并的 PR 归入下一批，不存在丢改动。修复 Agent 不参与发布互斥，也不需要发布心跳。
- **Release 工单（AP-328，统一归属 `RELEASE` 项目）**：发布成功（批次或 hotfix 单发）登记 Release 日志后，Release Agent 在 **RELEASE 项目**（<https://117.62.207.234:8482/RELEASE/board>）创建 **1 张 Release 工单**追踪本批工单与 Release 日志的关联，并**创建后立即置为 `Closed`（已关闭）**——发布已完成，Release 工单只做归档追踪，**不得停留在 `Draft`（草稿）列等待人工确认**（历史上遗留在草稿列的 AP-320 / AP-327 / AP-332 / AP-328 均为已发布完成的 Release 工单，直接关闭）。规范：
  - 归属：**RELEASE 项目**，所有项目的 release 都放这里，不按项目拆开；标题必须带项目前缀：`Release <releaseId> — <项目> 批次发布（AP-xxx / AP-xxx）`（项目取 issue 所属项目标识，如 `AP` / `QH` / `SSO` / `WS`），hotfix 单发在标题标注 `(hotfix)`；description 只写一句「追踪 <工单列表> 的合并发布与 Release 日志关联」；
  - 发布完成评论：写 Release ID、Release 日志编号、发布时间与耗时、归档大小、网站不可用时长、发布环境；
  - **本批工单清单必须用表格展示**（Markdown 表格，AP-321 起看板评论已支持渲染；表头 `工单 | 标题 | PR`，PR 列给完整 PR 链接），**不展示 merge commit**；多个工单每行一个：

    | 工单 | 标题 | PR |
    | --- | --- | --- |
    | [AP-321](/p/issues/AP-321) | 评论 Markdown 表格渲染与依赖类型 | https://github.com/188867052/agent-pilot/pull/482 |
    | [AP-325](/p/issues/AP-325) | 标题行优先级可编辑 | https://github.com/188867052/agent-pilot/pull/486 |

  - 创建后直接 `move_issue` 到 `Closed`（已关闭），不再等人工确认；关联的 Release 日志通过「Release 工单编号」字段指向该工单；
  - 批次内各 issue 的收尾 comment 需给该 Release 工单链接（`https://117.62.207.234:8482/p/issues/<RELEASE-工单号>`）；
  - 权限：Agent 账号必须具备 RELEASE 项目的写权限（`get_project` / `list_issues` / `create_issue` / `add_comment` 可用）；返回「不是该项目成员」时按 §0.4 处理并上报，不得跳过建单。
- **失败处理**：构建失败或健康检查不通过时，保留/切回上一 release（`previous`），批次内 issue 保持 `Pending Release`，Release Agent 在各自评论说明失败原因与下一步，并通知对应修复 Agent 跟进；不得置 `Testing`（更不得置 `Pending Verification`）。**失败时同样建 Release 工单**（标题加 `[失败]` / `[回滚]` 前缀，评论写失败阶段与回滚结论），置 `Closed` 归档。
- **紧急单发（hotfix，AP-326）**：工单详情页提供 hotfix 开关（`IsHotfix`，仅项目管理员可开关，接口 `PUT /api/issues/{id}/hotfix`，变更记入字段历史）。处理流程：
  1. 修复 Agent 领取工单时读取 `isHotfix`（MCP `get_issue` 返回同名字段）；`isHotfix=true` 或管理员评论明确要求立即发布 / P0 阻断时，**PR squash merge 并删除分支后同样置 `待发布`，由 Release Agent 接手**（修复 Agent 不自行部署）。
  2. **Release Agent 轮询到 `isHotfix=true` 的 `待发布` 工单时，不等任何阈值、立即单发**：`heartbeat(working, currentTask="hotfix 部署 …")` → `list_agents` 确认发布互斥 → 对 `main` HEAD 部署 → `/api/health` 返回 ok → 登记 1 条 Release 日志与 Release 工单（标题标注 `(hotfix)`，创建后按上方「Release 工单」规则直接置 `Closed`）→ 将工单由 `待发布` 直接置 `待测试`（交棒给 TestAgent 在正式环境验证）。
  3. 收尾评论首行写 `状态：待发布 → 待测试（hotfix 单发）`，并注明「hotfix 单发」及原因（详情页 hotfix 开关 / 管理员评论要求 / P0 阻断），其余仍按 §0.2 多行格式附 PR、部署、Test Evidence、已删除分支、Release 工单链接（功能验证由 TestAgent 执行，Release Agent 不写「线上校验」结论）；随后由 TestAgent 在正式环境验证，通过后置 `待验收`，不通过则置 `待回复`（§0.1.6）。
  4. hotfix 开关保持开启作为历史标记，不自动清除；非 hotfix 工单仍严格走批次队列，不得滥用 hotfix 插队。
- **兼容既有规则**：一个 issue 一个 PR、merge 后立即删分支、开工置 `进行中`、收尾多行格式、`Test Evidence` 等规则不变；0.1「逐个处理」中的「部署 → 收尾」在批次场景下由 Release Agent 以批次为单位统一执行；「正式环境验证」由 TestAgent 在 `待测试` 列单独执行（Release Agent 不测试）。
- **效果度量**：采集每日发布次数、累计不可用时长、合并到待测试（部署完成）等待时间（P95）、待测试到待验收（验证耗时）分布，对照调研文档 §7 目标（每日发布 30 → 8–12 次、累计不可用 ≤ 30 s、等待 P95 ≤ 30–45 分钟）复盘。

### 0.1.5 发布职责交接：修复 Agent 到 PR 合并为止（Release Agent 接手）

**从本规则起，修复 Agent 的职责边界是「改代码 → 一个 PR → squash merge → 写 comment → 置 `待发布`」；部署、Release 日志、Release 工单全部由 Release Agent 完成，修复 Agent 不再做这些。**

- **修复 Agent 必须做的**：建分支 → 提交 → PR → squash merge → 删分支 → 把 issue 置 `待发布` → comment 写 `状态：进行中 → 待发布`，附 PR 链接与「已并入待发布队列，交由 Release Agent 发布」。`autoExecute=false` 仍只留分支、不 merge、不入队。
- **修复 Agent 禁止做的**：执行 `deploy/deploy.sh` 或任何部署脚本；登记 Release 日志；创建 / 更新 Release 工单；把 issue 从 `待发布` 改到 `待测试` / `待验收`；以「已部署 / 已上线」措辞写 comment；在 `list_agents` / `heartbeat` 里声明「批次发布中」。
- **hotfix 也一样**：`isHotfix=true` 的工单由修复 Agent 合并后置 `待发布`，Release Agent 轮询发现后立即单发（不等阈值），见 §0.1.3「紧急单发」。
- **Release Agent 必须做的**：轮询每个项目的 `待发布` 列（§0.1.3）；按触发条件执行批次或 hotfix 单发；发布成功（`/api/health` 返回 ok）后把批次内 issue 由 `待发布` → `待测试`，并逐条补评论与 Release 工单链接。**不做功能测试 / 线上校验**——验证交给 TestAgent。
- **TestAgent 必须做的**：轮询每个项目的 `待测试` 列（§0.1.6）；在正式环境验证工单是否完成；验证通过后把 issue 由 `待测试` → `待验收`，并逐条补评论；验证不通过则评论说明证据并把状态改为 `待回复`（`Waiting Reply`），首行带 `[需要回复]` 并 `@`/通知对应修复 Agent 跟进。
- **依赖工单（§0.1.2.1）**：依赖工单的「上线」以 Release Agent 把其推到 `待测试` 为准；主工单的正式环境验证建立在依赖已部署上线之上（待测试 / 待验收 / 已关闭均视为已上线）。

### 0.1.6 正式环境验证：TestAgent 接手「待测试」（AP-363）

**从本规则起，三段交棒：修复 Agent → `待发布`；Release Agent → `待测试`；TestAgent → `待验收`。TestAgent 不再新建测试环境，验证对象就是正式环境（<https://117.62.207.234:8482>）上刚刚发布的那个 release。**

`待测试`（`Testing`）的语义：**代码已经部署到正式环境，但还没有人确认这个 issue 描述的问题真的被解决 / 需求真的可用**。进入条件只有一个：Release Agent 完成部署且 `/api/health` 返回 ok，并把工单由 `待发布` 推到 `待测试`（Release Agent 不在这里做任何功能验证，验证全部由 TestAgent 承担）。

- **轮询**：TestAgent 启动时 `register_agent` 登记唯一名称（如 `Test Agent`）；循环 `list_issues(columnId=<待测试列id>, sort=...)` 读取队列，**每 30 秒轮询一次**，空闲时 `heartbeat(idle)`；无队列时保持轮询，不退出、不等人工唤醒。
- **领取（不改列 + 心跳占位）**：`待测试` 列本身就是队列，TestAgent 在验证期间**不移动工单**（工单留在 `待测试`）。领取顺序固定为：① `list_agents` 确认没有其他 Agent 的 `currentIssueKey` 等于该工单；② `heartbeat(working, currentIssueKey=<工单>, currentTask="正式环境验证 …")` 占位；③ `add_comment` 首行写 `[TestAgent] 开始验证 …` 声明占据。若第 ① 步发现已被他人占位，跳过该工单换下一张，不重复验证、不追加评论。
- **验证方式（只读）**：TestAgent **不写业务代码、不改 description、不合并 PR、不执行部署脚本**；按 issue 的「验收标准 / 复现步骤 / Test Evidence」在正式环境逐条核对：
  1. 读 issue 描述与全部评论，提取可观察的验收点（页面路径、接口、期望现象、涉及账号 / 项目 / 数据）；
  2. 在正式环境逐条验证（页面操作、接口调用、日志 / 数据核对），必要时用截图 / 响应片段作为证据；
  3. 能查明「改动确实在线上生效」的最小证据（例如新状态列出现、接口返回新字段、页面文案变化）必须给出；
  4. 无法在正式环境验证的点（如需破坏性数据操作）不猜测，直接在评论说明「未覆盖原因」，交由人工验收拍板。
- **通过**：`move_issue` 到 `待验收`，并按 §0.2 多行格式补评论，首行写 `[TestAgent] 状态：待测试 → 待验收`，正文至少包含：`- 验证环境：正式环境（<releaseId>）`、`- 验证点（逐条：结论 + 证据）`、`- 未覆盖项（如无写「无」）`、`- Release 工单：<链接>`。结尾统一写「待人工验收」。
- **不通过**：**不得**置 `待验收`，也不得直接置 `已关闭`，**也不得退回 `进行中`**。评论首行写 `[TestAgent] 状态：待测试 → 待回复（验证未通过）`，第二行写 `[需要回复]` 并说明需要谁答复、回复后下一步；正文写清失败现象、复现步骤、期望 vs 实际、证据，然后把 issue 移到 `Waiting Reply`（待回复）并 `@`/通知对应修复 Agent 跟进（修复 Agent 或人工答复后，再把工单移回 `进行中` 按 §0.1 重新走一遍）。`待回复` 不算完成，也不参与超期自动回退。
- **验证互斥**：同一时刻只有一个 TestAgent 在验证同一工单；`heartbeat(working, currentTask="正式环境验证 …")` 只在验证期间使用。`currentTask` 中**不得**出现「批次发布中」「hotfix 部署」字样（那是 Release Agent 的发布互斥）。
- **与 Release Agent 的边界**：TestAgent 不改 `待发布` 列、不参与发布互斥、不建 Release 工单；Release Agent 也不越过 `待测试` 直接置 `待验收`。两者各自轮询自己的列，互不抢单。
- **统计口径**：`待测试` 不算完成，仍计入 `OpenIssueCount`；只有 `待验收` 与 `已关闭` 算完成（见 §0.1 统计口径）。

### 0.1.4 多 Agent 并发处理（AP-313）

多个 Agent 使用**完全相同**的一段提示词并发处理「待办」工单，彼此不通信、不分工，**全部协调只通过看板状态（列 + 评论 + 心跳）完成**。可直接复制的统一提示词与场景推演见 `docs/AP-313-multi-agent-concurrency-prompt.md`。

- **统一提示词**：所有 Agent 使用 `docs/AP-313-multi-agent-concurrency-prompt.md` §2 的同一段提示词，只替换 `{{AGENT_NAME}}`（唯一名称，如 `Work Buddy`）与 `{{AGENT_TYPE}}`；不得给不同 Agent 不同分工或不同的领单规则。
- **心跳唯一且必须**：启动时 `register_agent` 登记唯一名称；每 ≤5 分钟 `heartbeat` 上报一次（空闲 `idle`；处理中 `working` + `currentIssueKey` + `currentTask`）。**`currentTask` 中的「批次发布中」「hotfix 部署」字样只属于 Release Agent 的发布互斥（见 §0.1.3），修复 Agent 不得使用。**
- **原子领取（CAS，强制）**：领取工单必须用 `move_issue(columnId=15, expectedFromColumnId=14)`；只有返回成功才算拥有该工单。返回失败/冲突即视为已被他人领取，**立即放弃并换下一张**（不重试同一张、不追加评论、不报错刷屏）。领取前先 `list_agents` 排除心跳 `working` 且 `currentIssueKey` 相同的工单；**禁止**抢 `进行中` / `待回复` / `待发布` / `待测试` / `待验收` 列里别人的工单。
- **占用自检**：建分支前检查 `GET /repos/188867052/agent-pilot/git/ref/heads/AP-<编号>`，返回 200 说明分支已存在（他人占用）→ 立即停止本单，不推送任何代码；禁止 force push、禁止改他人 PR、禁止一单多 PR。
- **处理中即时退出**：沿用 §0.1.2 每 5 秒 `get_issue` 轮询；若工单被移出 `进行中`（改派、退回、关闭、被他人接手）→ 立即停止处理：不推送、不合并、不再改状态与评论，释放本地改动、心跳回 `idle` 后重新选单。
- **每次写操作前复核持有权**：写评论 / 改列 / 合并前重新 `get_issue` 确认仍在 `进行中`；收尾移动用 `expectedFromColumnId=15` 做 CAS 保护，防止覆盖人工或他人的状态变更。
- **发布互斥（只约束 Release Agent）**：批次发布（§0.1.3）与 hotfix 单发同一时刻只允许一个执行者 **Release Agent** 执行。部署前先 `heartbeat(working, currentTask="批次发布中 …")` / `"hotfix 部署 …"`，再 `list_agents` 确认没有其他 Agent 的 `currentTask` 含「批次发布」/「hotfix 部署」；若有人在发布则等 30 秒后复查；发布完成（登记 1 条 Release 日志或失败回滚收尾）后才释放互斥。**修复 Agent 不部署，不参与该互斥，也不发送这两个 currentTask。**
- **无单可做时**：`heartbeat(idle)` 后等待 60 秒再查 `待办`，有新单立即领取（处理期间新出现的工单同样按此领取），不要停摆等人工唤醒；不要自行新建重复工单。
- **Release Agent 单独成列**：Release Agent 是唯一允许轮询「待发布」列的 Agent（§0.1.3），不处理 `待办`；修复 Agent 不执行 `list_issues(columnId=<待发布列>)` 抢单，也不执行部署、不建 Release 工单。**TestAgent 单独成列**：TestAgent 是唯一允许轮询「待测试」列的 Agent（§0.1.6），只在正式环境做验证、不改业务代码、不合并 PR；修复 Agent 不执行 `list_issues(columnId=<待测试列>)` 抢单。
- **冲突以看板为准**：任何本地快照、记忆与看板最新读取冲突时，以看板为准；`autoExecute=false` 只留分支不 merge 的规则对每个修复 Agent 同样适用。

### 0.2 每次改动必须同步到看板（Track）

**顺序铁律（适用于所有项目：AP / QH / CLOUD / SSO / WS 等）：修复 Agent 负责「提交代码 → 建 PR 并 merge → 置 `Pending Release` 待发布（并入队列交棒）」；Release Agent 负责「部署成功 → `/api/health` 返回 ok → 更新 issue 记录（补部署 comment + 把状态置为 `Testing` 待测试），不做功能测试 / 线上校验」；TestAgent 负责「在正式环境验证 issue 是否完成 → 通过则置 `Pending Verification` 待验收，不通过则置 `Waiting Reply` 待回复并评论失败证据」。三段顺序都不能颠倒，修复 Agent 不得越过交棒点做部署或写「已上线」，Release Agent 不得越过 TestAgent 直接置 `待验收`，也不得代写「线上校验通过」。**

- **禁止**先补 comment 或先置状态、之后再部署/改代码。 issue 记录必须与当时线上真实状态一致，否则会被打回（历史上曾因此返工）。
- comment「部署」行填写的时间，必须是已经完成部署且 `/api/health` 返回 ok 之后的真实时间（Release Agent 不在这里做功能验证）；此刻才允许写 comment、改状态。功能是否真的可用由 TestAgent 在 `待测试` 列验证并给出结论。
- 若因任何原因部署/校验尚未完成，宁可暂时不动 issue 记录，也不要提前写「已部署 / 已上线」。

**每次有新的改动（代码、配置、部署、文档、界面等任何变更），都必须在所属项目（或相关项目）的看板中记录，便于 track。**

- **同一需求的后续调整（样式优化、bug 修复、补充验证等）不要再新建 issue**，直接在该需求原 issue 下追加 comment；只有全新的独立需求才创建新 issue。
- 看板地址：<https://117.62.207.234:8482>
- **description 只写需求**：一句话说清要做什么即可，不要写变更时间、影响范围、验证结果、线上地址等过程信息。
- **description 只在创建时写一次**：作为需求快照。变更时间、影响范围、具体改动、验证结果、PR 链接、部署结果、后续决策等（**不再写 merge commit**，AP-328），**一律追加 comment**，禁止反复覆盖 description。
- **最高优先级：禁止改动用户已在 issue 中添加的描述（description）**：无论用户填写的是纯文本、HTML、含附件引用的内容，任何 agent、脚本、seed 或批量数据修复都**不得覆盖、精简、清空或改写**已有 issue 的 description；「先备份到 comment 再精简」同样禁止。上线任何会写 `Issues.Description` 的 seed / 数据修复前必须确认不会碰用户填写的描述；发现被误改时须立即从 comment 备份或历史记录恢复原描述，并停用导致覆盖的脚本/seed。所有补充一律以 comment 追加。
- **「影响范围」只写功能层面的影响**：说明哪些页面、功能或操作会受影响（如「所有 issue 详情页的操作区」「列表页的分页控件」），**不要写改了哪些代码文件、组件或接口**；文件级改动只写在 PR body 里，不写进 issue 记录。
- **自动追加的 comment 统一使用以下多行格式**（每行以 `- ` 开头、标签加粗；AP-204 起 `Test Evidence` 必须独立成行，不再附在「线上校验」行尾；AP-233 起如删除过 PR 分支，追加 `- **已删除分支**：…` 一行；不要写多余段落或标题）：
  ```text
  - **PR**：<PR 完整链接> （状态 Merged）
  - **部署**：<YYYY-MM-DD HH:mm> 发布至 https://117.62.207.234:8482 ，/api/health 返回 {"status":"ok"}（由 Release Agent 在发布后补写；纯文档/无运行代码改动时写「纯文档改动，无需部署」）
  - **线上校验**：<TestAgent 在正式环境验证时补写的校验方式或关键文本>，确认<功能>已上线或未通过；测试步骤必须附上被改动/被验证页面的完整链接（如 https://117.62.207.234:8482/settings?tab=service ），不要只写文字（Release Agent 不写本行结论）
  - **Test Evidence**：涉及 UI 的改动必须附证据图（截图上传为 issue 附件并内嵌 `<img>` + 可复现测试流程，见 0.3）；无 UI 影响的改动写明「无 UI 影响，无截图」
  - **已删除分支**：`AP-<编号>`（AP-233：合并后实际删除的 PR 分支；多个逐行列出，没有则写「无」）
  ```
  示例：
  ```text
  - **PR**：https://github.com/188867052/agent-pilot/pull/4 （状态 Merged）
  - **部署**：2026-12-22 11:08 发布至 https://117.62.207.234:8482 ，/api/health 返回 {"status":"ok"}
  - **线上校验**：打开看板 <https://117.62.207.234:8482/> 检查“上一页/下一页/每页/分页”文本，确认分页已上线
  - **Test Evidence**：<img src="/api/attachments/88/download" alt="看板分页"> + 测试流程（登录 <https://117.62.207.234:8482/login> → 打开看板 → 检查分页控件）
  ```
- **【AP-188】三行格式的换行是硬性要求：行与行之间必须用真实换行符 `\n` 分隔，禁止把三行拼成一行。** 前端已支持纯文本按行渲染、`- ` 自动渲染为项目符号列表、`1. ` 自动渲染为有序列表、`**加粗**` 与 `` `行内代码` `` 生效，也支持纯文本里夹带 `<img>` 证据图后其余各行仍分行；但若在 JSON 里写成空格连接的单行字符串（例如 `- PR：xxx - 部署：xxx`），前端只会看到一个长段落，无法还原成列表。发送前自查 payload 的 `body` 是否含 `\n`，发送后用 `list_comments` 读回确认换行与列表未被压平。
- **【AP-188】纯文本 comment 里的裸尖括号按字面展示。** 正文里的 `a<b`、`{"status":"ok"}` 等不会再被当作标签解析；若要写真正的富文本，请使用成对的块级标签（`<p>` / `<ul>` / `<pre>` 等），此时按 HTML 白名单渲染，正文中的 `\n` 不再自动换算行，需自行用 `<br>` 或分段。
- **Agent 人工撰写的「修复完成 / 验证收尾」类 comment** 不受上述三行格式限制，但必须使用 HTML 富文本分段、类目加粗（`**需求**` → `**改动**` → `**验证**` → `**关联**`），以需求为主、着重讲改了什么，不要一整段纯文本堆砌；裸 URL 后留空格换行或用 `<a href="...">`。
- **写 comment / description 时，裸 URL 后面必须留空格或换行，不要紧接着写中文/全角标点**（如 `http://x/y）：说明`）；需要紧贴中文时用显式 `<a href="...">...</a>`。富文本自动链接只识别 URL 合法字符，紧贴中文会让后文被吞进 href、链接打不开。
- **【禁止假 PR / 假 issue 链接】**（AP-136）：评论里提到 PR、commit 或 ticket 时，必须给出真实可点击的链接（如 `https://github.com/188867052/agent-pilot/pull/204` 或 `<a href="/p/issues/AP-130">AP-130</a>`），**禁止**只写裸编号（如 `PR #200`）或伪造 `/p/issues/<KEY>-<数字>` 链接；前端自动链接 issue key 时必须对照后端真实项目标识白名单，**不能只用正则匹配**，避免 `UTF-8` 这类编码/版本号被误链为 `/p/issues/UTF-8`（UTF 不是项目标识）。
- **【comment 里提到 git 分支必须写分支的 git 链接，不要写裸编号】**（AP-197）：评论正文里提到某条 git 分支时，**禁止**只写裸编号（如 `AP-196`）——它与 issue key 同形，会被前端按项目标识白名单自动链接成工单地址 `/p/issues/AP-196`，点进去是工单而不是分支，极易被误读成 ticket 链接。正确写法是直接给出该分支的 git 链接 `https://github.com/188867052/agent-pilot/tree/<分支名>`，或用富文本 `<a href="https://github.com/188867052/agent-pilot/tree/AP-196">AP-196</a>`；指向分支的 commit 时同理写成 `.../commit/<sha>` 链接。
  - **分支已删除也要写链接（AP-204 / AP-328）**：收尾评论提到分支时，即使分支已随合并删除，也必须写 PR 链接（**不再展示 merge commit / squash commit 链接**，AP-328），禁止写「分支 AP-xxx 已删除」这类裸分支名。
  - **反引号包裹无效**：`` `AP-196` `` 只是行内代码样式，前端自动链接仍会把里面的裸 key 链接成工单地址，不能用来规避本条。
  - **自查方法**：写完 comment 后用 `list_comments` 读回或直接看页面——若分支名变成了指向 `/p/issues/...` 的链接，说明写成了裸编号，须改成分支 git 链接重发。
- **【强制 UTF-8 编码，防止中文变 `?` 乱码】**（AP-130）：在 Windows 上（Git Bash / PowerShell 默认代码页常为 GBK/936），**禁止**把含中文的评论正文直接通过 `python -c "..."`、`python - <<'PY'`、`curl -d '中文'` 或 PowerShell 内联字符串传给看板接口——非 UTF-8 管道会把中文逐字替换成 `?`（AP-123 / AP-125 / AP-131 曾出现整段 `????` 评论，2026-12-24 已重写修复）。正确做法：
  1. 把评论正文写入 UTF-8 编码的 `.py` 脚本文件（如 `ap123_finish.py`），脚本内构造 payload 时用 `json.dumps(body, ensure_ascii=True)`（默认 `ensure_ascii=True` 会把中文转成 `\uXXXX` ASCII 转义，不受 shell 代码页影响），再执行该脚本经 MCP 发送（见 0.4）；
  2. 直接用 `\uXXXX` Unicode 转义构造纯 ASCII JSON payload。
  - **Windows PowerShell 5.1 的 `Invoke-RestMethod` / `Invoke-WebRequest` 同样会吞中文**：`-ContentType 'application/json'` 不带 charset 时，PS5 把 `-Body <字符串>` 按 ISO-8859-1/ASCII 编码发出，中文逐字变 `?`（已实测复现）。要用 PowerShell 发请求必须传字节并声明 charset：`-Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'`，否则改用上面第 1 种 `.py` 脚本方式。
  提交后必须读回（MCP `list_comments`）校验最新评论中不含连续 `?`（`????`）；发现乱码立即修正重发，而不是追加说明或原样保留。
- 类型建议：新功能 `Story`、界面/配置调整 `Task`、缺陷修复 `Bug`；优先级一般 `Medium`，重要修复 `High`。
- 本仓库即 Agent Pilot 服务本身，线上地址：<https://117.62.207.234:8482>（systemd 服务）。

完整可执行流程见 **0.4 MCP 交互规范**（AP-189 起，工单交互统一走 MCP，不再用 REST 拼 body 操作看板）。

- issue 详情页使用新 URL 格式 `/p/issues/<KEY>-<项目内序号>`（如 `/p/issues/AP-3`）；旧格式 `/p/AP/issues/<数据库 id>` 已废弃，不要再用它定位 issue。
- 注意：新 URL 里的序号是**项目内序号**，不是数据库全局 id。例如全局 id 38 对应 `WORKSPACE-5`，不能写成 `WORKSPACE-38`。

### 0.2.1 性能优化类工单必须附优化前后性能对比报告（AP-318）

- 任何以「性能优化 / 提速 / 优化 API 性能」为目标的 bug 或需求，在写到 ticket 上的收尾 comment（或 `autoExecute=false` 时的 `[需要回复]` comment）中，**必须附优化前后性能对比报告**，否则不得置 `待发布` / `待验收`。
- 报告须包含：相同数据集与相同查询口径下的优化前/后 avg、p95、max（或执行耗时）、CPU 时间与逻辑读/数据库往返对比；注明测量环境、样本量、测量方法与可复现步骤；线上 `/settings?tab=performance` 的历史基线可作为优化前依据，但代码改动需同时提供同口径实测对比，避免仅凭线上波动下结论。
- **报告展示格式**：可使用成对的块级 HTML 标签（`<h3>` / `<table>` / `<thead>` / `<tbody>` / `<tr>` / `<th>` / `<td>` / `<p>` / `<strong>`）输出表格与标题，也可使用 Markdown 表格（AP-321 起看板评论已支持渲染，需含表头行与 `| --- |` 分隔行）；不得只贴未渲染的纯文本源码。
- **禁止用 `WITH (INDEX(...))` 等强制索引提示掩盖回归**：参数化 `OR` 谓词引用未包含在覆盖索引中的 `NVARCHAR(MAX)` 列时，强制覆盖索引会触发逐行键查找，逻辑读可能成倍放大；应以 `SET STATISTICS TIME/IO ON` 实测验证，让优化器按实际谓词选择索引。

### 0.3 自动 UI 测试与 Test Evidence（强制）

**适用范围**：任何涉及前端、页面、交互、路由、样式或登录 / SSO 跳转的改动（包括仅改配置但影响界面的情况）。禁止只靠手动点击或肉眼检查代替自动化 UI 测试。

**自动 UI 测试要求**：
- 必须使用浏览器自动化（推荐 Playwright）编写并运行可重复的端到端用例，覆盖本次改动的关键路径与相关回归路径（例如：SSO 登录 → 看板操作 → issue 详情 → 退出登录）。
- 必须在**部署后针对线上地址**执行；本地通过不能替代线上复测。若仓库尚无 UI 测试框架，改动时一并补齐（`e2e/` 用例 + `npm run test:e2e` 脚本），不得以此为由跳过。
- 同时运行 `npm run typecheck`、`npm run build`、`npm test` 与 `dotnet test`（如适用），记录命令与通过结果。

**Test Evidence（必须随 issue comment 提交，截图必须直接加到 comment 里）**：
1. **截图（必选）**：自动 UI 测试在关键步骤生成 PNG 截图，保存到 `artifacts/ui-evidence/<ISSUE-KEY>/`（如 `artifacts/ui-evidence/AP-44/board.png`）；**必须将本次线上版本的真实渲染截图通过 `POST /api/issues/<IssueId>/attachments` 上传为 issue 附件，并在收尾 comment 中用 `<img src="/api/attachments/<附件ID>/download" alt="...">` 直接嵌图展示**（仅写本地路径不算完成 evidence）。截图不提交 git（必要时加入 `.gitignore`），本地留存用于上传。
2. **测试流程**：可复现的步骤化记录，至少包含测试地址、测试账号、逐步操作、每步预期与实际结果、执行命令、通过 / 失败结论。

**与顺序铁律的衔接**：自动 UI 测试未通过、或 issue comment 未附 Test Evidence 时，**禁止**将 issue 置为 `待测试` / `待验收`，也禁止在评论里写「已上线 / 校验通过」；修复后必须重跑并补充证据。

### 0.4 与 Agent Pilot 平台交互必须走 MCP（AP-189 起强制）

**Agent 对看板 / issue / comment 的一切读写，一律通过平台内置的 MCP 服务完成，禁止再手写 REST 拼 body 调用 `/api/issues`、`/api/comments` 等接口来操作工单。**（附件上传除外，见下）

- **端点**：`POST https://117.62.207.234:8482/api/mcp`（Streamable HTTP，JSON-RPC 2.0）；说明页 <https://117.62.207.234:8482/settings?tab=mcp>（该页提供「一键测试」连通性验证，AP-185）。
- **认证**：与 REST 相同的 `Authorization: Bearer <accessToken>`（登录/SSO 换票取得；工具以 token 所属用户身份执行，comment 作者即该账号，须为 Agent 账号）。
- **握手顺序**：`initialize` → 发 `notifications/initialized` 通知（返回 202）→ `tools/list` → `tools/call`。未实现方法（`resources/*`、`prompts/*`）返回 -32601，不要依赖。
- **常用工具**（`tools/call` 的 `name` + `arguments`）：
  | 场景 | 工具 | 关键参数 |
  | --- | --- | --- |
  | 确认身份/项目 | `whoami`、`list_projects` | — |
  | 取看板与列 id | `get_project` / `get_board` | `projectKey`（如 `AP`、`RELEASE`） |
  | 读工单 | `get_issue` | `issueKey`（如 `AP-189`）或 `issueId` |
  | 筛选工单 | `list_issues` | `projectKey`、`columnId`、`priority` 等 |
  | 状态流转 | `move_issue` | `issueId`、`issueKey`、`columnId`、`columnName` |
  | 追加评论 | `add_comment` | `issueId`、`issueKey`、`body` |
  | 读评论 | `list_comments` | `issueId`、`issueKey` |
  | 建单/改字段 | `create_issue` / `update_issue` | 只更新显式传入字段；description 规则见 0.2 |
  | Agent 心跳 / 检测 | `heartbeat`、`check_agent_heartbeat` | `name`、`status`、`currentIssueKey`、`currentTask`、`startedAt` |
- **典型调用**（纯 ASCII payload，中文用 `\uXXXX` 转义，见 0.2 编码规范）：

```bash
curl -s -X POST https://117.62.207.234:8482/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"add_comment","arguments":{"issueId":2848,"issueKey":"AP-189","body":"- PR：…\n- 部署：…\n- 线上校验：…"}}}'
```

- **收尾要求不变**：收尾置列前必须完成 0.2 顺序铁律；`move_issue` 到目标列后须用 `get_issue` / `list_comments` 读回校验状态与评论正文（无 `????` 乱码）。**修复 Agent 的收尾目标是 `move_issue` 到 `待发布`；Release Agent 的收尾是 `待发布` → `待测试`（只部署 + `/api/health` ok，不测试），并在 RELEASE 项目（<https://117.62.207.234:8482/RELEASE/board>）建 Release 工单；TestAgent 的收尾是 `待测试` → `待验收`（验证不通过则改到 `待回复` 并评论失败证据，首行带 `[需要回复]`）。**
- **例外**：测试证据截图上传暂无 MCP 工具，仍用 `POST /api/issues/<IssueId>/attachments`（multipart）；上传得到的附件 id 在 comment 中用 `<img src="/api/attachments/<id>/download">` 内嵌。

## 1. 项目概览

Agent Pilot：自建轻量项目与问题追踪系统，包含看板、issue、comment、SSO 登录。后端 .NET 10 + SQL Server (MSSQL)，前端 React/Vite/TypeScript。

- 本仓库路径：`agent-pilot`（`https://github.com/188867052/agent-pilot`）
- 关联项目：`D:\repos\sso`（统一身份认证，端口 8083）、`D:\repos\quant`、`D:\repos\workspace`
- **RELEASE 项目**：所有项目的 Release 工单统一归属这里（<https://117.62.207.234:8482/RELEASE/board>），由 Release Agent 创建与关闭，见 §0.1.3。

## 评论身份标记（AP-131）

- 任何 agent（AI 助手，如 TRAE、Work Buddy、Cursor 等）在 issue 下追加 comment 时，**正文开头必须标注自身身份**，格式为方括号标记，例如 `[TRAE]`、`[Work Buddy]`；可与状态说明写在一起：`[TRAE] 状态：待办 → 进行中…`（状态名一律用中文，见 0.1 状态流转条款）。
- 同一个 agent 在同一 issue 的后续 comment 保持同一身份标记；人工账号写入的 comment 不需要标记。
- 目的：多个 AI 助手并行处理时，人能一眼看出每条 comment 由谁产出，便于回溯。

## Agent 处理日志（AP-220）

- 每次处理工单时，必须通过 MCP 工具 `report_agent_activity` 登记一条 Agent 处理日志：`projectName`（项目名称，如 Agent Pilot）、`agentName`（当前 Agent 名称，如 Work Buddy）、`startedAt` / `finishedAt`（ISO 8601 起止时间）、`issueKey`（工单编号）与 `summary`（处理结果摘要）。
- 日志可在全局设置「Agent 处理日志」菜单（`/settings?tab=agents`）按处理时间、Agent 名称、项目名称、起止时间排序与搜索查看，也可用 MCP 工具 `list_agent_activities` 查询历史日志。

## Agent 心跳上报（AP-281）

- **Agent 在运行期间必须每 5 分钟通过 MCP 工具 `heartbeat` 上报一次工作状态**（`name` 必填，填当前 Agent 名称；`status` 取 `working` / `idle` / `stopped`；处理工单时同时带 `currentIssueKey` 与 `currentTask`，首次进入 `working` 可带 `startedAt`）。`report_agent_status` 语义相同。每次上报都会刷新 `Agents` 表的当前状态，并在 `AgentHeartbeats` 表追加一条状态上报记录。
- 开始处理工单时立即上报一次 `working` + 工单编号；长任务期间每完成一个步骤、或距上次上报接近 5 分钟时补报一次，**不得连续超过 5 分钟没有心跳**；处理完成且空闲时上报 `idle`；被叫停或下线时上报 `stopped`。
- **项目角色（AP-364）**：`register_agent` / `heartbeat` / `report_agent_status` 的 `agentType` 为项目角色，取值 `架构评审 Agent` / `Release Agent` / `开发 Agent` / `测试 Agent`（如 WorkBuddy-1252 用 `开发 Agent`，Release Agent 用 `Release Agent`，定时-架构评审用 `架构评审 Agent`，测试任务用 `测试 Agent`）；旧值 `WorkBuddy` / `General` / `AI` / `千问Go` / `Cloud` 会归一为 `开发 Agent`，其余非法值被拒绝。Agent 状态页「项目角色」列只展示项目角色，角色字典可在页面「配置项目角色」中维护（全局共享界面配置 `agent-roles`）。
- 超过 5 分钟未上报视为心跳超时（离线）。需要检测时调用 MCP 工具 `check_agent_heartbeat`（`name` 可选，不传检测全部 Agent），返回每个 Agent 的最后心跳时间、距上次心跳秒数、下次应上报时间、是否心跳超时与已超时秒数。
- 相同的上报与检测也可走 REST：上报 `POST /api/agents/heartbeat`，检测 `GET /api/agents/heartbeat-check?name=<Agent 名称>`。
