# 看板记录与 Test Evidence 附卷

> 配套入口 `instruction.md`；**强制规则以入口 §0.2 / §0.3 为准**，本文只放格式细则、示例与防坑清单。章节号沿用原编号。

## 0.2 看板记录规范（细则）

**顺序铁律**（入口 §0.1「三段交棒」为唯一表述）：修复 Agent 负责「提交代码 → 建 PR 并 merge → 置 `待发布`」；Release Agent 负责「部署成功 → `/api/health` ok → 补部署 comment + 置 `待测试`，不做功能测试 / 线上校验」；TestAgent 负责「正式环境验证 → 通过置 `待验收`，不通过置 `待回复` 并评论失败证据」。三段顺序不能颠倒。

- **禁止**先补 comment 或先置状态、之后再部署/改代码，issue 记录必须与当时线上真实状态一致，否则会被打回。部署 comment 的时间必须是已完成部署且 `/api/health` 返回 ok 之后的真实时间；若部署/校验尚未完成，宁可暂时不动 issue 记录，也不要提前写「已部署 / 已上线」。
- **每次有新的改动**（代码、配置、部署、文档、界面等任何变更）都必须在所属项目（或相关项目）看板记录；看板地址 <https://117.62.207.234:8482>。
- **同一需求的后续调整**（样式优化、bug 修复、补充验证等）**不要再新建 issue**，直接在该需求原 issue 下追加 comment；只有全新独立需求才创建新 issue。
- **description 规则**：只写需求（一句话说清要做什么即可），不要写变更时间、影响范围、验证结果、线上地址等过程信息；**只在创建时写一次**作为需求快照，变更时间、影响范围、具体改动、验证结果、PR 链接、部署结果、后续决策等（**不再写 merge commit**，AP-328）一律追加 comment，禁止反复覆盖 description。
- **最高优先级：禁止改动用户已在 issue 中添加的描述（description）**：无论用户填写的是纯文本、HTML、含附件引用的内容，任何 agent、脚本、seed 或批量数据修复都**不得覆盖、精简、清空或改写**已有 issue 的 description；「先备份到 comment 再精简」同样禁止。上线任何会写 `Issues.Description` 的 seed / 数据修复前必须确认不会碰用户填写的描述；发现被误改时须立即从 comment 备份或历史记录恢复原描述，并停用导致覆盖的脚本/seed。所有补充一律以 comment 追加。
- **「影响范围」只写功能层面**：说明哪些页面、功能或操作会受影响（如「所有 issue 详情页的操作区」「列表页的分页控件」），**不要写改了哪些代码文件、组件或接口**；文件级改动只写在 PR body 里。
- **类型与优先级建议**：新功能 `Story`、界面/配置调整 `Task`、缺陷修复 `Bug`；优先级一般 `Medium`，重要修复 `High`。

### 自动追加 comment 的多行格式

每行以 `- ` 开头、标签加粗（AP-204 起 `Test Evidence` 独立成行；AP-233 起如删除过 PR 分支追加 `- **已删除分支**：…`；不要写多余段落或标题）：

```text
- **PR**：<PR 完整链接> （状态 Merged）
- **部署**：<YYYY-MM-DD HH:mm> 发布至 https://117.62.207.234:8482 ，/api/health 返回 {"status":"ok"}（由 Release Agent 在发布后补写；纯文档/无运行代码改动时写「纯文档改动，无需部署」）
- **线上校验**：<TestAgent 在正式环境验证时补写的校验方式或关键文本>，确认<功能>已上线或未通过；测试步骤必须附上被改动/被验证页面的完整链接（如 https://117.62.207.234:8482/settings?tab=service ），不要只写文字（Release Agent 不写本行结论）
- **Test Evidence**：涉及 UI 的改动必须附证据图（截图上传为 issue 附件并内嵌 `<img>` + 可复现测试流程，见 §0.3）；无 UI 影响的改动写明「无 UI 影响，无截图」
- **已删除分支**：`AP-<编号>`（AP-233：合并后实际删除的 PR 分支；多个逐行列出，没有则写「无」）
```

示例：

```text
- **PR**：https://github.com/188867052/agent-pilot/pull/4 （状态 Merged）
- **部署**：2026-12-22 11:08 发布至 https://117.62.207.234:8482 ，/api/health 返回 {"status":"ok"}
- **线上校验**：打开看板 <https://117.62.207.234:8482/> 检查“上一页/下一页/每页/分页”文本，确认分页已上线
- **Test Evidence**：<img src="/api/attachments/88/download" alt="看板分页"> + 测试流程（登录 <https://117.62.207.234:8482/login> → 打开看板 → 检查分页控件）
```

### 换行、HTML 与链接规范

- **【AP-188】三行格式的换行是硬性要求**：行与行之间必须用真实换行符 `\n` 分隔，禁止拼成一行。前端已支持纯文本按行渲染、`- ` 项目符号、`1. ` 有序列表、`**加粗**` 与 `` `行内代码` ``，也支持夹带 `<img>` 后其余各行仍分行；若在 JSON 里写成空格连接的单行字符串，前端只会看到一个长段落。发送前自查 payload `body` 含 `\n`，发送后用 `list_comments` 读回确认换行与列表未被压平。
- **【AP-188】纯文本 comment 里的裸尖括号按字面展示**：`a<b`、`{"status":"ok"}` 不再被当作标签解析；若要写真正的富文本，使用成对块级标签（`<p>` / `<ul>` / `<pre>` 等），此时按 HTML 白名单渲染，正文中的 `\n` 不再自动换算行，需自行用 `<br>` 或分段。
- **Agent 人工撰写的「修复完成 / 验证收尾」类 comment** 不受上述三行格式限制，但必须使用 HTML 富文本分段、类目加粗（`**需求**` → `**改动**` → `**验证**` → `**关联**`），以需求为主、着重讲改了什么，不要一整段纯文本堆砌；裸 URL 后留空格换行或用 `<a href="...">`。
- **裸 URL 后面必须留空格或换行**，不要紧接中文/全角标点（如 `http://x/y）：说明`）；需要紧贴中文时用显式 `<a href="...">...</a>`，否则后文会被吞进 href。
- **【禁止假 PR / 假 issue 链接】**（AP-136）：评论里提到 PR、commit 或 ticket 时必须给真实可点击链接（如 `https://github.com/188867052/agent-pilot/pull/204` 或 `<a href="/p/issues/AP-130">AP-130</a>`），**禁止**只写裸编号（`PR #200`）或伪造 `/p/issues/<KEY>-<数字>` 链接；前端自动链接 issue key 时必须对照后端真实项目标识白名单，**不能只用正则匹配**，避免 `UTF-8` 被误链为 `/p/issues/UTF-8`。
- **【comment 里提到 git 分支必须写分支的 git 链接，不要写裸编号】**（AP-197）：**禁止**只写裸编号（如 `AP-196`）——与 issue key 同形，会被前端自动链接成 `/p/issues/AP-196`，极易误读为工单。正确写法：`https://github.com/188867052/agent-pilot/tree/<分支名>` 或 `<a href="...">AP-196</a>`；指向分支的 commit 同理写 `.../commit/<sha>`。
  - **分支已删除也要写链接（AP-204 / AP-328）**：收尾评论提到分支时，即使已随合并删除，也必须写 PR 链接（**不再展示 merge commit / squash commit 链接**，AP-328），禁止写「分支 AP-xxx 已删除」这类裸分支名。
  - **反引号包裹无效**：`` `AP-196` `` 仍会被前端自动链接，不能用来规避本条。
  - **自查方法**：写完 comment 后用 `list_comments` 读回或直接看页面，若分支名变成指向 `/p/issues/...` 的链接，须改成分支 git 链接重发。
- **【强制 UTF-8 编码，防止中文变 `?` 乱码】**（AP-130）：Windows 上（Git Bash / PowerShell 默认代码页常为 GBK/936）**禁止**把含中文的评论正文直接通过 `python -c "..."`、`python - <<'PY'`、`curl -d '中文'` 或 PowerShell 内联字符串传给看板接口——非 UTF-8 管道会把中文逐字替换成 `?`（AP-123 / AP-125 / AP-131 曾出现整段 `????` 评论）。正确做法：
  1. 把评论正文写入 UTF-8 编码的 `.py` 脚本文件，脚本内构造 payload 时用 `json.dumps(body, ensure_ascii=True)`（把中文转成 `\uXXXX` ASCII 转义），再执行该脚本经 MCP 发送；
  2. 直接用 `\uXXXX` Unicode 转义构造纯 ASCII JSON payload。
  - **Windows PowerShell 5.1 的 `Invoke-RestMethod` / `Invoke-WebRequest` 同样会吞中文**：不带 charset 时 PS5 按 ISO-8859-1/ASCII 编码发出，中文逐字变 `?`。要用 PowerShell 发请求必须 `-Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'`，否则改用第 1 种 `.py` 脚本方式。
  - 提交后必须用 MCP `list_comments` 读回校验最新评论中不含连续 `?`（`????`）；发现乱码立即修正重发，而不是追加说明或原样保留。

## 0.3 自动 UI 测试与 Test Evidence（细则）

**适用范围**：任何涉及前端、页面、交互、路由、样式或登录 / SSO 跳转的改动（包括仅改配置但影响界面的情况）。禁止只靠手动点击或肉眼检查代替自动化 UI 测试。

**自动 UI 测试要求**：
- 必须使用浏览器自动化（推荐 Playwright）编写并运行可重复的端到端用例，覆盖本次改动的关键路径与相关回归路径（例如：SSO 登录 → 看板操作 → issue 详情 → 退出登录）。
- 必须在**部署后针对线上地址**执行；本地通过不能替代线上复测。若仓库尚无 UI 测试框架，改动时一并补齐（`e2e/` 用例 + `npm run test:e2e` 脚本），不得以此为由跳过。
- 同时运行 `npm run typecheck`、`npm run build`、`npm test` 与 `dotnet test`（如适用），记录命令与通过结果。

**Test Evidence（必须随 issue comment 提交，截图必须直接加到 comment 里）**：
1. **截图（必选）**：自动 UI 测试在关键步骤生成 PNG 截图，保存到 `artifacts/ui-evidence/<ISSUE-KEY>/`（如 `artifacts/ui-evidence/AP-44/board.png`）；**必须将本次线上版本的真实渲染截图通过 `POST /api/issues/<IssueId>/attachments` 上传为 issue 附件，并在收尾 comment 中用 `<img src="/api/attachments/<附件ID>/download" alt="...">` 直接嵌图展示**（仅写本地路径不算完成 evidence）。截图不提交 git（必要时加入 `.gitignore`），本地留存用于上传。
2. **测试流程**：可复现的步骤化记录，至少包含测试地址、测试账号、逐步操作、每步预期与实际结果、执行命令、通过 / 失败结论。

**与顺序铁律的衔接**：自动 UI 测试未通过、或 issue comment 未附 Test Evidence 时，**禁止**将 issue 置为 `待测试` / `待验收`，也禁止在评论里写「已上线 / 校验通过」；修复后必须重跑并补充证据。
