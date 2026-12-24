# Agent Pilot 项目指令

> **AI 助手必读**：修改仓库前先阅读本文。主流 AI 编码工具（Cursor / Claude Code / Codex / GitHub Copilot 等）会自动发现并加载仓库根目录指令文件。

## 0. 最高优先级规则

### 0.1 代码提交必须走 Pull Request（提交代码 → 建 PR → merge，禁止直接 push 到 main）

**任何代码改动都不能直接提交到 `main`。必须走完整 PR 流程：建分支 → 提交 → push 分支 → 创建 PR → merge 到 main。**

- **分支名必须使用对应的 Jira issue id**，格式为 `JIRA-<编号>`（例如 `JIRA-14`、`JIRA-16`），不要用 `feature/xxx` 之类的描述性名称。同一个 issue 需要多个分支时，可在 id 后加简短后缀（如 `JIRA-16-doc`）。
- **一个 issue 只能对应一个单独的 PR，禁止把多个 issue 的改动合并进同一个 PR**（方便 track）；分支名、PR 标题与 squash merge commit title 均对应同一个 Jira 编号。
- **逐个处理（AP-101）**：一次只处理一个 ticket，完整走完「代码 → 单测 → 单 PR squash merge → 部署 → 线上校验 → Jira 评论与状态」后才开始下一个；PR 分支名必须与正在处理的 ticket 编号匹配（如 `AP-95`，返工/补充可用 `AP-95-doc`），严禁把多个 ticket 的代码、测试或 e2e 断言混入同一个分支或 PR。
- **优先级排序（AP-101）**：每次从看板选取下一个待处理 ticket 时，优先处理优先级高的任务（`Highest` > `High` > `Medium` > `Low`），同优先级按编号顺序。

- **commit title 必须带 Jira 编号**，统一格式：`<type>: JIRA-<编号> <简短描述>`（例如 `fix: JIRA-21 收尾 comment 作者改回 Agent + 幂等 seed`）。`<type>` 取 `feat` / `fix` / `chore` / `docs` / `refactor` 等；编号必须来自本仓库 issue 所对应的 `JIRA` 看板 issue；描述跟在编号后、简明扼要。没有对应 issue 的改动先在 `JIRA` 看板建 issue 再提交。squash merge 的 `commit_title` 同样遵守此格式。

- 仓库：`https://github.com/188867052/agent-pilot`（私有；匿名 GitHub API 返回 404，需带 token）
- 认证：本机 git credential manager 已配置，`git push` 可直接用；调 GitHub API 取 token：

```bash
TOKEN=$(printf "protocol=https\nhost=github.com\n\n" | git credential fill | grep '^password=' | cut -d= -f2-)
```

- 标准流程（`main` 为基线）：

```bash
# 1) 同步 main（若有本地未推提交先 git push origin main）
git checkout main && git pull origin main

# 2) 建分支并提交
git checkout -b JIRA-<编号>
git add -A && git commit -m "feat: JIRA-<编号> 改动说明"

# 3) push 分支
git push -u origin JIRA-<编号>

# 4) 创建 PR
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  -H "Content-Type: application/json" \
  -d '{"title":"feat: JIRA-<编号> 改动说明","head":"JIRA-<编号>","base":"main","body":"变更内容/验证结果"}' \
  https://api.github.com/repos/188867052/agent-pilot/pulls

# 5) squash merge（<PR号> 为上一步返回的 number）
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  -H "Content-Type: application/json" \
  -d '{"commit_title":"feat: JIRA-<编号> 改动说明 (#<PR号>)","merge_method":"squash"}' \
  https://api.github.com/repos/188867052/agent-pilot/pulls/<PR号>/merge

# 6) 本地同步并清理分支
git checkout main && git pull origin main
git branch -d JIRA-<编号> && git push origin --delete JIRA-<编号>
```

- 验证：PR 页面显示 `Merged`；本地 `git log` 能看到 merge commit；工作区干净。
- 配套：merge 后给相关 Jira issue 补 comment，带 PR 链接与 merge commit 链接。

**是否自动 merge / 部署，由 issue 的「自动执行」（`autoExecute`）字段决定**（给 AI agent 用的开关，默认 `true`）：

- 处理某个 issue 前先读取它的 `autoExecute`（`GET /api/issues/key/<KEY>` 返回的 `autoExecute` 字段）。
- `autoExecute = true`：改完代码走完整流程——建分支 → PR → squash merge → 部署 → 按 0.2 三行格式补 comment。
- `autoExecute = false`：只建分支 + PR 把代码留在分支上，**不要 merge、不要部署**；comment 注明「代码在分支 `<branch>`，等待人工决定是否合并/部署」。

**issue 工作流状态（看板列）与 agent 的职责边界**：

工作流共 5 个状态，顺序为 `Draft`（草稿）→ `To Do`（待办）→ `In Progress`（进行中）→ `Done`（已完成）→ `Close`（关闭）。

- `Draft` 草稿：需求刚记录，尚未开始。
- `To Do` 待办：已排期，等待处理。
- `In Progress` 进行中：agent 正在开发。
- `Done` 已完成：agent 已 build 完成并部署。
- `Close` 关闭：验收通过，问题彻底完成、可关闭。

**agent 必须按执行进度更新 issue 状态**（这是硬性要求，不要忘记）：

- **一开始处理这个 issue（动手改代码）就立刻把状态改成 `In Progress`（进行中）**。
- **部署完成、health ok 后把状态改成 `Done`（已完成）**，并按 0.2 三行格式补 comment。
- **不要自己改成 `Close`**；`Close` 只能由人工验收通过后关闭。
- 更新状态用 `PUT /api/issues/<IssueId>`，body 里带 `columnId`（对应目标列的 id，从 `GET /api/projects/<KEY>` 的 `columns` 取）以及其它必填字段的完整快照，避免覆盖丢失其它字段。
- **每次变更 issue 状态都必须同时追加一条 comment 说明状态变更原因与当前处理策略**（如 `To Do` → `In Progress` 时说明已开始处理、`autoExecute` 取值、是否只建分支不部署）；**收尾置 `Done` 的状态说明 comment 结尾统一用「待人工验收」**，不再写「Close 留待人工验收」等措辞。评论作者必须为 Agent（`agent@sso.com`）；不要只改状态不留记录。
- `Done` 与 `Close` 在统计上都算「完成」（计入完成数/完成点数/迭代完成判定），但 `OpenIssueCount` 会把两者都排除。

### 0.2 每次改动必须同步到 Jira（Track）

**顺序铁律（适用于所有项目：JIRA / QUANT / SSO / WORKSPACE 等，不止 JIRA 自身）：先提交代码 → 建 PR 并 merge → 部署成功 → `/api/health` 返回 ok → 线上校验通过，最后才更新 Jira（补三行 comment + 把状态置为 `Done`）。顺序绝不能颠倒。**

- **禁止**先补 comment 或先置 `Done`、之后再部署/改代码。 Jira 记录必须与当时线上真实状态一致，否则会被打回（JIRA-21 曾因此返工）。
- comment「部署」行填写的时间，必须是已经完成部署、health ok 且功能已在线上校验通过之后的真实时间；此刻才允许写 comment、改状态。
- 若因任何原因部署/校验尚未完成，宁可暂时不动 Jira，也不要提前写「已部署 / 已上线」。

**每次有新的改动（代码、配置、部署、文档、界面等任何变更），都必须在 Jira 项目 `JIRA`（或相关项目）的看板中记录，便于 track。**

- **同一需求的后续调整（样式优化、bug 修复、补充验证等）不要再新建 issue**，直接在该需求原 issue 下追加 comment；只有全新的独立需求才创建新 issue。
- 看板地址：<http://122.51.32.81:8082>
- **description 只写需求**：一句话说清要做什么即可，不要写变更时间、影响范围、验证结果、线上地址等过程信息。
- **description 只在创建时写一次**：作为需求快照。变更时间、影响范围、具体改动、验证结果、PR 链接、merge commit、部署结果、后续决策等，**一律追加 comment**，禁止反复覆盖 description。
- **最高优先级：禁止改动用户已在 Jira 添加的描述（description）**：无论用户填写的是纯文本、HTML、含附件引用的内容，任何 agent、脚本、seed 或批量数据修复都**不得覆盖、精简、清空或改写**已有 issue 的 description；「先备份到 comment 再精简」同样禁止。上线任何会写 `Issues.Description` 的 seed / 数据修复前必须确认不会碰用户填写的描述；发现被误改时须立即从 comment 备份或历史记录恢复原描述，并停用导致覆盖的脚本/seed。所有补充一律以 comment 追加。
- **「影响范围」只写功能层面的影响**：说明哪些页面、功能或操作会受影响（如「所有 issue 详情页的操作区」「列表页的分页控件」），**不要写改了哪些代码文件、组件或接口**；文件级改动只写在 PR body 里，不写进 Jira。
- **自动追加的 comment 统一使用以下三行格式**（每行以 `- ` 开头，不要写多余段落或标题）：
  ```text
  - PR：<PR 链接> （状态 Merged）
  - 部署：<YYYY-MM-DD HH:mm> 发布至 http://122.51.32.81:8082 ，/api/health 返回 {"status":"ok"}
  - 线上校验：<校验方式或关键文本>，确认<功能>已上线；涉及 UI 的改动必须附 test evidence（截图上传为 Jira 附件并内嵌于 comment + 可复现测试流程，见 0.3）
  ```
  示例：
  ```text
  - PR：https://github.com/188867052/agent-pilot/pull/4 （状态 Merged）
  - 部署：2026-12-22 11:08 发布至 http://122.51.32.81:8082 ，/api/health 返回 {"status":"ok"}
  - 线上校验：包括“上一页/下一页/每页/分页”文本，确认分页已上线；test evidence：artifacts/ui-evidence/JIRA-44/board.png + 测试流程（登录 → 打开看板 → 检查分页控件）
  ```
- **Agent 人工撰写的「修复完成 / 验证收尾」类 comment** 不受上述三行格式限制，但必须使用 HTML 富文本分段、类目加粗（`**需求**` → `**改动**` → `**验证**` → `**关联**`），以需求为主、着重讲改了什么，不要一整段纯文本堆砌；裸 URL 后留空格换行或用 `<a href="...">`。
- **写 comment / description 时，裸 URL 后面必须留空格或换行，不要紧接着写中文/全角标点**（如 `http://x/y）：说明`）；需要紧贴中文时用显式 `<a href="...">...</a>`。富文本自动链接只识别 URL 合法字符，紧贴中文会让后文被吞进 href、链接打不开。
- **【禁止假 PR / 假 issue 链接】**（AP-136）：评论里提到 PR、commit 或 ticket 时，必须给出真实可点击的链接（如 `https://github.com/188867052/agent-pilot/pull/204` 或 `<a href="/p/issues/AP-130">AP-130</a>`），**禁止**只写裸编号（如 `PR #200`）或伪造 `/p/issues/<KEY>-<数字>` 链接；前端自动链接 issue key 时必须对照后端真实项目标识白名单，**不能只用正则匹配**，避免 `UTF-8` 这类编码/版本号被误链为 `/p/issues/UTF-8`（UTF 不是项目标识）。
- **【强制 UTF-8 编码，防止中文变 `?` 乱码】**（AP-130）：在 Windows 上（Git Bash / PowerShell 默认代码页常为 GBK/936），**禁止**把含中文的评论正文直接通过 `python -c "..."`、`python - <<'PY'`、`curl -d '中文'` 或 PowerShell 内联字符串传给 Jira API——非 UTF-8 管道会把中文逐字替换成 `?`（AP-123 / AP-125 / AP-131 曾出现整段 `????` 评论，2026-12-24 已用 `PUT /api/comments/<id>` 重写修复）。正确做法二选一：
  1. 把评论正文写入 UTF-8 编码的 `.py` 脚本文件（如 `ap123_finish.py`），用 `json.dumps(body, ensure_ascii=True)` 发送（默认 `ensure_ascii=True` 会把中文转成 `\uXXXX` ASCII 转义，不受 shell 代码页影响），再执行该脚本；
  2. 直接用 `\uXXXX` Unicode 转义构造纯 ASCII JSON payload。
  - **Windows PowerShell 5.1 的 `Invoke-RestMethod` / `Invoke-WebRequest` 同样会吞中文**：`-ContentType 'application/json'` 不带 charset 时，PS5 把 `-Body <字符串>` 按 ISO-8859-1/ASCII 编码发出，中文逐字变 `?`（已实测复现）。要用 PowerShell 发请求必须传字节并声明 charset：`-Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'`，否则改用上面第 1 种 `.py` 脚本方式。
  提交后必须读回 `GET /api/issues/<id>/comments` 校验最新评论中不含连续 `?`（`????`）；发现乱码立即用作者本人 `PUT /api/comments/<commentId>`（body `{"body":"..."}`）按 UTF-8 重写，而不是追加说明或原样重发。
- 类型建议：新功能 `Story`、界面/配置调整 `Task`、缺陷修复 `Bug`；优先级一般 `Medium`，重要修复 `High`。
- 本仓库即 Agent Pilot 服务本身（原 Jira Lite），线上地址：<http://122.51.32.81:8082>（systemd 服务）。

完整可执行流程（2026-12-22 已验证）：

```bash
BASE=http://122.51.32.81:8082

# 1) 登录取 token（演示账号；不要用 GitHub 的 token）
TOKEN=$(curl -s -X POST -H "Content-Type: application/json" \
  -d '{"email":"admin@jira.local","password":"Passw0rd!"}' \
  "$BASE/api/auth/login" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")

# 2) 创建 issue：description 只写需求，只写这一次
#    返回的 id 供下面追加 comment 使用，key（如 JIRA-3）用于详情页 URL
curl -s -X POST -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" \
  -d '{"title":"改动说明","description":"一句话需求描述","type":"Story","priority":"Medium"}' \
  "$BASE/api/projects/JIRA/issues"

# 3) 追加 comment：严格用上面规定的三行格式（- PR / - 部署 / - 线上校验）
curl -s -X POST -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" \
  -d '{"body":"- PR：<PR 链接> （状态 Merged）\n- 部署：<YYYY-MM-DD HH:mm> 发布至 http://122.51.32.81:8082 ，/api/health 返回 {\"status\":\"ok\"}\n- 线上校验：<关键文本>，确认<功能>已上线"}' \
  "$BASE/api/issues/<IssueId>/comments"
```

- issue 详情页使用新 URL 格式 `/p/issues/<KEY>-<项目内序号>`（如 `/p/issues/JIRA-3`）；旧格式 `/p/JIRA/issues/<数据库 id>` 已废弃，不要再用它定位 issue。
- 注意：新 URL 里的序号是**项目内序号**，不是数据库全局 id。例如全局 id 38 对应 `WORKSPACE-5`，不能写成 `WORKSPACE-38`。

### 0.3 自动 UI 测试与 Test Evidence（强制）

**适用范围**：任何涉及前端、页面、交互、路由、样式或登录 / SSO 跳转的改动（包括仅改配置但影响界面的情况）。禁止只靠手动点击或肉眼检查代替自动化 UI 测试。

**自动 UI 测试要求**：
- 必须使用浏览器自动化（推荐 Playwright）编写并运行可重复的端到端用例，覆盖本次改动的关键路径与相关回归路径（例如：SSO 登录 → 看板操作 → issue 详情 → 退出登录）。
- 必须在**部署后针对线上地址**执行；本地通过不能替代线上复测。若仓库尚无 UI 测试框架，改动时一并补齐（`e2e/` 用例 + `npm run test:e2e` 脚本），不得以此为由跳过。
- 同时运行 `npm run typecheck`、`npm run build`、`npm test` 与 `dotnet test`（如适用），记录命令与通过结果。

**Test Evidence（必须随 Jira comment 提交，截图必须直接加到 comment 里）**：
1. **截图（必选）**：自动 UI 测试在关键步骤生成 PNG 截图，保存到 `artifacts/ui-evidence/<ISSUE-KEY>/`（如 `artifacts/ui-evidence/JIRA-44/board.png`）；**必须将本次线上版本的真实渲染截图通过 `POST /api/issues/<IssueId>/attachments` 上传为 Jira 附件，并在收尾 comment 中用 `<img src="/api/attachments/<附件ID>/download" alt="...">` 直接嵌图展示**（仅写本地路径不算完成 evidence）。截图不提交 git（必要时加入 `.gitignore`），本地留存用于上传。
2. **测试流程**：可复现的步骤化记录，至少包含测试地址、测试账号、逐步操作、每步预期与实际结果、执行命令、通过 / 失败结论。

**与顺序铁律的衔接**：自动 UI 测试未通过、或 Jira comment 未附 test evidence 时，**禁止**将 issue 置为 `Done`，也禁止在「线上校验」行写「已上线 / 校验通过」；修复后必须重跑并补充证据。

## 1. 项目概览

Agent Pilot（原 Jira Lite）：自建轻量项目与问题追踪系统，包含看板、issue、comment、SSO 登录。后端 .NET 10 + SQLite，前端 React/Vite/TypeScript。

- 本仓库路径：`agent-pilot`（`https://github.com/188867052/agent-pilot`）
- 关联项目：`D:\repos\sso`（统一身份认证，端口 8083）、`D:\repos\quant`、`D:\repos\workspace`

## 评论身份标记（AP-131）

- 任何 agent（AI 助手，如 TRAE、Work Buddy、Cursor 等）在 issue 下追加 comment 时，**正文开头必须标注自身身份**，格式为方括号标记，例如 `[TRAE]`、`[Work Buddy]`；可与状态说明写在一起：`[TRAE] 状态：To Do → In Progress…`。
- 同一个 agent 在同一 issue 的后续 comment 保持同一身份标记；人工账号写入的 comment 不需要标记。
- 目的：多个 AI 助手并行处理时，人能一眼看出每条 comment 由谁产出，便于回溯。
