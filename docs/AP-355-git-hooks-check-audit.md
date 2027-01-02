# AP-355：仓库 git pre-commit / post-commit 等 hooks 现有 check 调查

> 调查结论：**仓库当前没有任何 git hooks（pre-commit / post-commit / commit-msg / pre-push 等），本地仓库、全局 git 配置、GitHub 分支保护 / ruleset、GitHub webhook 也都没有配置；所有质量 check 都只存在于 CI（GitHub Actions）与 `deploy/deploy.sh` 两个「非 git hook」环节。** 因此本地执行 `git commit` / `git push` 时不会触发任何自动 check。下文逐项列出实际存在的 check 与风险、补齐 hook 的建议基线。

## 1. 调查方法与证据

- 调查时间：2026-12-31（Asia/Shanghai），基线 `main = 9de35bda`（`feat: WS-91 迁移运行器包装迁入 SharedKit 1.5.0 (#511)`）。
- 仓库文件树（GitHub API `GET /git/trees/main?recursive=1`，675 项）中匹配 `hook / pre-commit / post-commit / commit-msg / pre-push / hooksPath / husky / lefthook / install-hooks` 的结果：**0 个**（仅有 `frontend/src/hooks/*.ts` 业务 React hooks，与 git hooks 无关）。
- 仓库根目录无 `.git/hooks`（仓库本身不可能携带，属正常）、无 `.husky/`、无 `lefthook.yml`、无 `.pre-commit-config.yaml`、无 `commitlint.config.*`、无 `package.json` 的 `prepare` 脚本；`frontend/package.json` 无 lint/format/commitlint 脚本。
- 本地 `D:\repos\agent-pilot\.git\hooks` 只有 git 默认的 `*.sample` 示例文件（12 个，均未启用）；本地 `.git\config` 无 `core.hooksPath`；全局 `~/.gitconfig` 只有 `safe.directory` / `user.name` / `user.email`，无 hooks 配置。
- GitHub 侧：9 个分支、无 tag；`GET /branches/main/protection` 返回 404「Branch not protected」；`GET /rulesets` 404（未启用规则集）；`GET /hooks` 返回 `[]`（无仓库 webhook）；`/actions/permissions` 为 enabled、`allowed_actions=all`。
- 历史：全仓库提交记录中 `git log --grep=hook -i` 仅命中一条与 git hooks 无关的修复（`0d7fb82 fix: AP-138 修复 IssuePage hooks 顺序…`）；`docs/` 71 篇文档与 `instruction.md`（44,995 B）均未提及 git hooks。

## 2. 实际存在的 check（按触发时机）

| 环节 | 触发时机 | 实际 check | 结果/阻塞行为 | 位置 |
|---|---|---|---|---|
| 本地 `git commit` | pre-commit / commit-msg / post-commit | **无** | 不阻塞；commit message 是否带 `AP-<编号>` 全靠规范约束 | 无配置 |
| 本地 `git push` | pre-push | **无** | 不阻塞；就算把坏代码推上分支也不会被本地拦下 | 无配置 |
| GitHub PR 创建/更新 | `pull_request` | CI：后端 `dotnet build -c Release -p:AnalysisLevel=latest`（Roslyn 分析器）+ `dotnet test -c Release`；前端 `npm ci` → `typecheck` → `npm test`（vitest）→ `npm run build` → `npm audit --audit-level=high` | 只报告失败，**不阻断合并**（main 无分支保护/ruleset）；后端与前端是两个独立 job | `.github/workflows/ci.yml` |
| push 到 main | `push: branches: [main]` | 同 CI 两个 job；**另外**触发 `deploy.yml`：`test` job（前端安装/typecheck/test/build + 后端测试）→ `deploy` job（部署前 health & performance 快照 → `deploy/deploy.sh` → 部署后快照对比，超过阈值退出码 44） | 失败仅变红，不阻止后续 push；部署 job 在 `test` 未通过时不会跑；但线上 `deploy/deploy.sh` 是本地/Agent 直接执行的，**不受 CI 控制** | `.github/workflows/ci.yml` + `.github/workflows/deploy.yml` |
| `deploy/deploy.sh` 发布前 | Agent 本地执行发布 | ① SpLint（`backend/tools/SpLint` 校验 `Migrations/StoredProcedures`）；② ViewLint（`backend/tools/ViewLint` 校验 `Migrations/Views`）；③ `npm install && npm run build`（含 `tsc --noEmit`）；④ `dotnet publish -c Release -r linux-x64 --self-contained`；⑤ `release_manifest.py` 计算 sha256/大小/权限生成清单与 `SHA256SUMS`；⑥ 远端 `stage-release.sh` 逐文件校验 + 硬链接复用 + 切换 + 健康检查（失败自动回滚 `previous`） | 任一失败**中止发布**，不起新 release | `deploy/deploy.sh` |
| 后端启动 | 服务启动 | SharedKit StoredProcedureValidator / ViewRunner 与 SpLint/ViewLint 同规则校验；Migrations/Tables 脚本幂等建表 + once 迁移 | 校验失败拒绝启动 | `deploy/install-server.sh`、`backend/api` |
| 前端 e2e | 手动 / Agent 收尾 | `npm run test:e2e`（18 个 `frontend/e2e/*.mjs`，直连线上） | 不进入 CI，纯人工/Agent 执行 | `frontend/package.json` |
| 代码格式 / 行尾 | 无 | **无 ESLint / Prettier / EditorConfig**；仅 `.gitattributes` 约定 `*.sh`、`*.sql` 用 LF | 不检查；Windows 上 `core.autocrlf` 风险靠规范规避 | `.gitattributes` |

## 3. 主要风险

1. **提交前零拦截**：拼写错误、类型错误、缺失测试、非法 SQL/存储过程、行尾被 CRLF 污染等，都要等到 CI（甚至上线后）才暴露；`autoExecute=true` 的 Agent 流程本地跑完测试再人工检查，兜底成本高。
2. **CI 不是门禁**：`main` 没有分支保护、也没有 ruleset，`ci.yml` 失败照样 merge / push；2026-12-29 09:15Z 起 CI 的 Backend `Unit tests` 步骤持续失败（从 `739ff122 feat: AP-266 Release 日志新增环境列并关联 Release 工单 (#464)` 开始，至最近一次 `9de35bda` 仍为 failure，见 Actions run `52726701131`；前端 job 通过），期间 main 未被拦截。
3. **commit message 无校验**：`instruction.md §0.1` 强制 `<type>: AP-<编号> <描述>` 格式，但没有 commit-msg hook 或 CI 步骤验证，全靠 Agent 自觉。
4. **push 后自动部署链路失效**：`deploy.yml` 在每次 push main 时触发且因 `test` 失败而到不了部署步骤；而实际发布一直是 Agent 本地 `deploy/deploy.sh`。两条发布路径并存且状态不一致，容易误判「push 就算发布」。
5. **本地无 hooksPath 兜底**：新 clone / 新 worktree 不会自动装上任何本地检查，团队各自的检查脚本也不可复用。

## 4. 建议（供管理员决定，不属本工单实现范围）

**最小基线（建议）**：在仓库放 `scripts/git-hooks/`（或 `.githooks/`），`git config core.hooksPath .githooks` 安装；提供 `scripts/install-git-hooks.(sh|ps1)` 供新 clone 一键安装。

| hook | 建议 check | 耗时控制 |
|---|---|---|
| `pre-commit` | 仅对暂存区改动执行：前端 `npm run typecheck`（tsc --noEmit）+ `npx vitest run <staged 相关测试>`；后端 `dotnet build` 快速检查（或 `dotnet test --filter` 增量）；`.sh`/`.sql` 行尾必须 LF（`git diff --cached --check` + 行尾脚本）；禁止大文件/密钥（matching `.gitignore` 之外） | 目标 ≤ 15 s；可用 `SKIP_HOOKS=1` 跳过 |
| `commit-msg` | 校验 `<type>: AP-<编号> <描述>`（type 白名单 feat/fix/chore/docs/refactor/perf/test/ci/build/style；含 `AP-\d+`）；可配置 `Merge` / `Revert` 豁免 | 毫秒级 |
| `pre-push` | 与 CI 对齐：后端 `dotnet test` + 前端 `npm run typecheck && npm test`（或按改动路径只跑一侧：`backend/**` 跑 dotnet test，`frontend/**` 跑前端）；确认分支名与测试相关 | 可控制在 1–3 min；`SKIP_HOOKS=1` 跳过 |
| `post-commit` | 轻量提示：打印本次 commit 是否包含代码改动、可选的「下一步：开 PR / 合并后删分支 / 待发布队列」提醒；**不做重耗时检查**（post-commit 不能阻塞 commit） | 毫秒级 |

**配套（一次性治理）**：

1. `main` 启用分支保护 / rulesets，把 CI 设为 required status checks（后端 build+test、前端 typecheck+test+build+audit），禁止未通过直接 merge。
2. 修复 2026-12-29 起持续失败的 Backend `Unit tests`（run `52726701131` job `163185687759`，失败步骤 `Unit tests`，推测与 AP-266 / SharedKit 迁移相关，需看日志确认）。
3. 二选一：让 `deploy.yml` 真正可用（配齐 `DEPLOY_*` vars 与 secrets、环境审批），或明确停用自动部署并只用 `deploy/deploy.sh`（避免两套发布路径混淆）。
4. `deploy/deploy.sh` 补 `dotnet test` 步骤，或约定本地发布前必须执行 `npm run typecheck && npm test && dotnet test`（写进 `instruction.md` / `docs/AP-307-deploy-ci-runbook.md`）。
5. 前端补 ESLint（含 TS 规则）+ Prettier，并在 pre-commit / CI 执行，防止样式和类型错误靠测试兜底。

## 5. 结论

- **git pre-commit / post-commit 等 hooks：当前没有任何配置**（仓库、本地 `.git/hooks`、全局配置均无；`.git/hooks` 仅有默认 `.sample`）。
- **现有的 check 全部在 git hook 之外**：GitHub Actions CI（PR 与 push main）、GitHub Actions Deploy（push main，当前因测试失败不可用）、`deploy/deploy.sh` 发布前 SpLint/ViewLint/前端 build/后端 publish/清单校验/远端健康检查与回滚、后端启动时存储过程与视图校验、以及不进 CI 的 `npm run test:e2e`。
- 最紧迫的未决问题是 CI Backend `Unit tests` 自 2026-12-29 起持续失败且 main 无门禁；其次是缺少 commit-msg / pre-commit / pre-push hook 的本地拦截。

## 6. 复现命令

```bash
# 1) 仓库树中找 hooks（675 项，0 命中 git hooks）
python -c "import urllib.request,json; req=urllib.request.Request('https://api.github.com/repos/188867052/agent-pilot/git/trees/main?recursive=1',headers={'Authorization':'Bearer '+TOKEN}); print([t['path'] for t in json.load(urllib.request.urlopen(req))['tree'] if any(k in t['path'].lower() for k in ('pre-commit','post-commit','commit-msg','pre-push','husky','lefthook','hookspath'))])"

# 2) 本地仓库 hooks 目录只有默认样例、无 hooksPath
ls .git/hooks | grep -v '\.sample$'   # 空
git config --get core.hooksPath       # 空

# 3) GitHub 侧无分支保护 / 无 ruleset / 无 webhook
#    GET /branches/main/protection → 404；GET /rulesets → 404；GET /hooks → []
```

## 7. 后续更新（AP-389，2027-01-02）

> 本文档第 1、2 节为 2026-12-31 的调查结论，此后仓库状态已变化，以本节为准。

- GitHub Actions CI 已于 AP-373 移除（`.github/workflows/ci.yml`、`deploy.yml` 已删除，`/actions/workflows total_count: 0`）；原 CI 校验收敛到本地 `scripts/local-check.sh`。
- AP-375 建立的 Ruleset `31021306`（`AP-375 main branch protection`，只作用于 `refs/heads/main`）在 AP-389 已清理：移除指向已删除 CI 的 `required_status_checks`（`Backend build & tests`、`Frontend typecheck, tests, build & audit`）与 Admin `bypass_actors`（`RepositoryRole(5)`、`bypass_mode: always`），只保留 `pull_request` + `non_fast_forward`。
- 现状口径：**远端没有服务端自动校验**（无 CI、无 required checks）；质量门禁由本地 `bash scripts/local-check.sh`（once 守卫 + 后端 `dotnet test` + 前端 typecheck/vitest/build）执行，合并前在本地运行。`README.md` 的「迁移 once 守卫」段落已同步为本口径。
