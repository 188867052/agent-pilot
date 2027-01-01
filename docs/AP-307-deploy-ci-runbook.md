# AP-307 部署 CI 化 + 自动回滚 + Release 日志自动登记

- 状态：已实现（脚本 + 本地校验/发布流程；GitHub Actions 工作流已按管理员 2027-01-01 决定移除）
- 关联：AP-249（增量发布 / release-manifest）、AP-254（不可用时长）、AP-266（Release 日志环境列与 Release 工单关联）、AP-296（性能接口与存储过程 lint）、AP-298（批次发布 Release Train）、AP-373（简化流程，移除 GitHub Actions）

> **2027-01-01 简化流程（AP-373）**：管理员决定「目前就我一个人在做，简化流程，GitHub Actions不需要了」，已移除 `.github/workflows/ci.yml` 与 `.github/workflows/deploy.yml`。原 CI 校验收敛到本地一键脚本 `scripts/local-check.sh`，发布继续使用本地 `deploy/deploy.sh`（健康门禁、自动回滚、Release 日志自动登记均保留）。

## 1. 交付内容

| 目标 | 实现 |
|---|---|
| 保留 `current` / `previous` 软链 | `deploy/install-server.sh` 切换 `current` 前记录旧版本，切换后更新 `/opt/agent-pilot/previous`；清理旧版本时永不删除 `current` 与 `previous` 指向的目录，并输出 `Previous release: <id|none>` |
| 健康检查失败自动回滚 | `install-server.sh` 重启后 30 秒（150 × 0.2s）健康检查仍不通过：把 `current` 切回 `previous`、重启服务、再次等待健康检查；成功输出 `ROLLBACK_OK previous=<旧> failed=<新>` 并以**退出码 43** 结束；失败输出 `ROLLBACK_FAILED ...` 退出 1；无上一版本输出 `ROLLBACK_SKIPPED` 退出 1 |
| `deploy.sh` 识别回滚 | 远端返回 43 时打印 `ROLLBACK_RESULT=ROLLBACK_OK ...` 并以 43 退出，不登记 Release 日志（发布未生效）；增量失败仍按原逻辑回退整包（42） |
| 发布完成后自动登记 Release 日志 | `deploy/deploy.sh` 校验通过后调用 `deploy/register_release_log.py` → `POST /api/release-logs`，带 `environment`（`DEPLOY_ENV`，默认「生产环境」）、`releaseTicketKey`（`RELEASE_TICKET_KEY`，可选）、归档大小、起止时间、`unavailableMs`；同时写 `artifacts/release-summary-<releaseId>.json`（commit、PR、变更文件数/模式、上一版本、耗时） |
| 本地校验（替代 CI） | `scripts/local-check.sh`：once 迁移守卫（`scripts/check_migrations_once.py`）→ 后端 `dotnet test`（本地 SQL Server 临时库，381 条用例）→ 前端 `typecheck` / `vitest`（`npm test`）/ `build`；原 `.github/workflows/ci.yml` 已移除 |
| 本地发布（替代 GitHub Actions deploy） | 合并 main 后在本地执行 `deploy/deploy.sh`：发布前 `verify_release.py snapshot` → 执行 `deploy/deploy.sh`（含存储过程 lint、前端构建、增量装配、健康门禁、自动回滚、Release 日志自动登记）→ 发布后再次 snapshot 并 `compare`，健康检查非 ok 或失败率/P95 回退超阈值时退出码 44 中止；原 `.github/workflows/deploy.yml` 已移除 |
| 配置与凭据管理 | 部署密钥只放 GitHub Secrets（`DEPLOY_SSH_KEY`、`DEPLOY_KNOWN_HOSTS`、`RELEASE_LOG_TOKEN` 或 `RELEASE_LOG_EMAIL/PASSWORD`）；服务器端业务密钥只存 `/etc/agent-pilot/agent-pilot.env`（0600）；新增 `deploy/agent-pilot.env.example` 注释说明 |

## 2. 环境变量（deploy.sh）

| 变量 | 默认 | 说明 |
|---|---|---|
| `DEPLOY_ENV` | `生产环境` | 写入 Release 日志「环境」列 |
| `RELEASE_TICKET_KEY` | 空 | 关联的 Release 工单编号（如 `AP-307`），写入 Release 日志「Release 工单」链接 |
| `RELEASE_LOG_TOKEN` | 空 | Agent Pilot 访问令牌；设置后自动登记 Release 日志 |
| `RELEASE_LOG_EMAIL` / `RELEASE_LOG_PASSWORD` | 空 | 未提供 token 时经 SSO 登录换票（clientId 默认 `agentpilot`） |
| `RELEASE_LOG_BASE_URL` | `https://117.62.207.234:8482` | 看板 API 地址 |
| `RELEASE_LOG_PROJECT` | `Agent Pilot` | Release 日志项目名 |
| `DEPLOY_SSH_KEY_FILE` | 空 | CI 用 SSH 私钥文件（`StrictHostKeyChecking=yes` 保持开启，配合 `~/.ssh/known_hosts`） |
| `DEPLOY_SSH_PORT` | `22` | SSH 端口 |

未配置任何 Release 日志凭据时，deploy.sh 跳过自动登记并打印提示（不改变原有部署行为）。

`verify_release.py`：

```bash
# 发布前
python3 deploy/verify_release.py snapshot --base-url https://117.62.207.234:8482 --range 1h --out /tmp/before.json
# 发布后
python3 deploy/verify_release.py snapshot --base-url https://117.62.207.234:8482 --range 1h --out /tmp/after.json
python3 deploy/verify_release.py compare --before /tmp/before.json --after /tmp/after.json --out /tmp/verify.json
# 退出码：0 通过；44 回退超阈值（中止流水线并人工决定是否回滚）
```

默认阈值：`/api/health` 必须 `ok`；失败率允许上升 ≤ 5 个百分点；P95 允许 ≤ 基线 × 2 或 +500ms 中的较大值（可用 `--max-failure-rate-delta` / `--max-p95-regression-ratio` / `--p95-slack-ms` 覆盖）。

## 3. 本地校验与发布流程（GitHub Actions 已移除）

1. **提交前校验**：在仓库根目录执行一键校验脚本，覆盖原 CI 全部检查项：
   ```bash
   bash scripts/local-check.sh
   ```
   依次执行：once 迁移守卫（`scripts/check_migrations_once.py`）→ 后端 `dotnet test`（本地 SQL Server 临时库，381 条用例）→ 前端 `npm run typecheck` / `npm test` / `npm run build`。
2. **发布工具自测**：`bash deploy/tests/run.sh`（release_manifest + release_automation + 增量组装场景测试）。
3. **本地发布**：合并到 `main` 后按 §2 配置环境变量，在本地执行：
   ```bash
   python3 deploy/verify_release.py snapshot --base-url https://117.62.207.234:8482 --range 1h --out /tmp/before.json
   bash deploy/deploy.sh
   python3 deploy/verify_release.py snapshot --base-url https://117.62.207.234:8482 --range 1h --out /tmp/after.json
   python3 deploy/verify_release.py compare --before /tmp/before.json --after /tmp/after.json --out /tmp/verify.json
   ```
   `deploy.sh` 仍保留存储过程 lint、前端构建、增量装配、健康门禁、自动回滚与 Release 日志自动登记；`compare` 在健康检查非 ok 或失败率/P95 回退超阈值时以退出码 44 中止并人工决定是否回滚。
4. **不再需要 GitHub 配置**：原 `.github/workflows/ci.yml` 与 `.github/workflows/deploy.yml` 已删除，无需配置 GitHub Secrets / Variables / Environments。

## 4. 低权限部署账号（推荐落地步骤，需人工在服务器执行一次）

当前部署以 `root` 登录（`DEPLOY_USER` 默认 `root`）。建议切换为专用账号，降低私钥泄露后的影响面：

```bash
# 服务器上（root）
useradd -m -s /bin/bash agentpilot-deploy
mkdir -p /home/agentpilot-deploy/.ssh && chmod 700 /home/agentpilot-deploy/.ssh
# 将 CI 的 DEPLOY_SSH_KEY 对应公钥写入 authorized_keys（chmod 600）
chown -R agentpilot-deploy:agentpilot-deploy /home/agentpilot-deploy/.ssh
# 仅允许无口令执行本仓库的安装脚本（脚本自身仍要求 root 运行，因此用受限 sudo 包装）：
cat > /etc/sudoers.d/agentpilot-deploy <<'EOF'
agentpilot-deploy ALL=(root) NOPASSWD: /usr/bin/bash /tmp/install-server.sh
EOF
chmod 440 /etc/sudoers.d/agentpilot-deploy
```

配套修改：远端调用改为 `sudo bash /tmp/install-server.sh ...`（`deploy.sh` 中 `run_remote_install` 一行；如需团队统一使用可在审批后直接切换 `DEPLOY_USER=agentpilot-deploy`）。服务器端业务配置（数据库密码、SSO ClientSecret、JWT Key、Release 日志令牌）只保存在 `/etc/agent-pilot/agent-pilot.env`（0600）与本地部署环境变量，不进仓库、不进日志。

## 5. 测试与验证

- `python deploy/tests/test_release_automation.py`：10 个用例（请求体构造与归一化/校验、POST 携带 Bearer 到 `/api/release-logs`、snapshot/compare 集成、CLI 退出码 0/44、本地一键校验脚本覆盖原 CI 步骤、GitHub Actions 工作流已移除、install-server/deploy.sh 回滚与自动登记静态断言）。
- `bash scripts/local-check.sh`：本地一键校验（once 守卫 + 后端 `dotnet test` 381/381 + 前端 typecheck / 438 条 vitest / build）全部通过。
- `bash -n deploy/install-server.sh deploy/deploy.sh scripts/local-check.sh` 语法检查通过。
- `deploy/tests/run.sh` 已纳入新测试（连同 release_manifest 与增量组装测试）。
- 回滚路径说明：健康检查失败场景无法在生产故意触发，采用「脚本逻辑 + 静态断言 + 语法检查」验证；`install-server.sh` 改动仅新增 `previous` 软链维护与失败分支，成功路径输出与原有 `Unavailable duration` 口径不变。上线后首次真实部署会自然产出 `artifacts/release-summary-<id>.json` 并验证成功路径。

## 6. 后续

- Release 工单自动创建/回填后续按 AP-312 方案 C 落地后，`RELEASE_TICKET_KEY` 可直接由发布流水线注入，实现 Release 日志 ↔ 发布单双向关联。
- 部署制品复用（本地预构建一次、deploy 直接上传）可在后续优化中减少重复构建耗时。
