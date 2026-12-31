# GitHub API 操作手册（纯操作，非规则）

> 对应原 `instruction.md` §0.1.1 的凭据读取与 bash 示例。强制约束见入口 §0.1 / §0.1.1，端点对照见 `docs/rules/dev-agent.md` §0.1.1。

## 0.1.1 凭据读取（非交互式，必须带 username）

token 从本机凭据管理器静默读取，**必须带上 `username`**——缺少 username 时 Git Credential Manager 会弹交互窗口，非交互环境直接报 `fatal: Cannot prompt because user interactivity has been disabled`：

```bash
TOKEN=$(printf "protocol=https\nhost=github.com\nusername=188867052\n\n" \
  | GIT_TERMINAL_PROMPT=0 git credential fill | grep '^password=' | cut -d= -f2-)

# 自检：应返回 "login":"188867052"
curl -s -H "Authorization: Bearer $TOKEN" https://api.github.com/user
```

## 标准流程（`main` 为基线）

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

## 检查清单

- PR 页面显示 `Merged`；本地 `git log` 能看到 merge commit；工作区干净。
- 该 PR 分支已不存在（`GET /repos/{repo}/git/ref/heads/AP-<编号>` 返回 404）。
- 提交后复查 PR 的 `additions/deletions`（`GET /repos/{repo}/pulls/<PR号>`），若远大于实际改动（如改十几行却显示几百行），几乎都是行尾或编码问题，须立即修正重提。
- 看板工单读写仍一律走 MCP（入口 §0.4），附件上传仍走 `POST /api/issues/<IssueId>/attachments`，与 GitHub API 无关。
