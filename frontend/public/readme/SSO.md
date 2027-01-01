# SSO 统一身份认证（自研，无第三方框架）

与 `D://repos//agent-pilot`、`D:\repos\quant` 配套的单点登录服务。三个项目统一部署在腾讯云 `agentpilot.ink`：

| 服务        | 端口 | systemd               | 数据库                      |
| ----------- | ---- | --------------------- | --------------------------- |
| SSO         | 8083 | `sso.service`         | SQL Server 库 `sso`         |
| Quant Hub   | 8080 | `qdcdata.service`     | SQL Server 库 `qdcdata`     |
| Agent Pilot | 8082 | `agent-pilot.service` | SQL Server 库 `agent-pilot` |

线上入口：

- SSO 管理台：<http://agentpilot.ink:8083/>（先登录，再选择进入哪个系统）
- SSO 登录页：<http://agentpilot.ink:8083/login>
- Quant Hub：<http://agentpilot.ink:8080/login>
- Agent Pilot：<http://agentpilot.ink/>

登录页不显示目标系统、不设默认系统；直接登录成功后进入 SSO 管理台，由用户选择要进入的系统。
从 Agent Pilot / quant 登录页点"SSO 登录"进入时，仍按原流程登录后回跳对应系统。

## 账号（口令均为 `123`，均为管理员）

- 管理员：`admin@sso.com`
- Agent：`agent@sso.com`（供 Agent 使用）

系统只保留这两个账号：种子脚本每次启动会清理白名单外的账号及其会话/票据。登录页不预填账号密码，但这两个账号可点击自动填充邮箱和密码。

## 技术栈

ASP.NET Core .NET 10 + SQL Server（EF Core）+ React/Vite/TypeScript。认证协议自己实现，无 IdentityServer / OpenIddict / Casbin 等第三方认证框架。

## 登录流程

```
用户 → 业务系统「SSO 登录」
     → 浏览器跳转到 SSO /login?clientId=&redirectUri=&state=&next=
     → SSO 有会话则免密换票；否则表单登录，校验中央账号
     → SSO 签发一次性 ticket，302 回到业务系统 /api/auth/sso/callback
     → 业务系统后端用 clientId + clientSecret 服务器到服务器调用 SSO /api/sso/tickets/validate
     → 票据一次性消费成功 → 业务系统按邮箱找/建本地影子账号 → 签发自己的 JWT → 前端登录
```

关键点：

- `clientSecret` 只存在于服务端配置（`Sso:Clients:<id>:Secret` 与业务系统 env），浏览器永远拿不到。
- ticket 120 秒内有效、一次性使用、绑定 `clientId` 与 `redirectUri`，重放会被拒绝。
- 直接打开 SSO `/login`（不带参数）不再报"请求参数有误"：无目标登录只建立会话并跳到 SSO 管理台 `/`，不签发任何业务系统票据。
- `/api/sso/config` 返回可选系统清单（`Sso:Targets` 配置 clientId / displayName / redirectUri / homeUrl），不含默认项；管理台据此列出系统，点击后调用 `/api/auth/authorize` 免密换票进入。
- 会话 Cookie 为 HttpOnly + SameSite=Lax，库中只存 token 哈希；登出即撤销。

## 本地开发

```bash
# 后端（HTTP 5083）
cd backend/api && dotnet run
# 前端（HTTP 5175，代理 /api → 5083）
cd frontend && npm install && npm run dev
```

## 数据库

表结构唯一来源是 `backend/api/Migrations/Tables/*.sql`；账号/客户端种子在 `Seeds/*.sql`（每次启动幂等）。启动时自动迁移，日志写入 `__MigrationLogs`。

## 部署

三个服务均已部署到腾讯云 `agentpilot.ink`（SSH 密钥登录），部署顺序：SSO → agent-pilot / quant。

```powershell
.\deploy\deploy.ps1          # 先部署 SSO，生成客户端共享密钥
# Git Bash: bash ./deploy/deploy.sh
```

第一次部署 SSO 时会在 `/etc/sso/sso.env` 生成两个客户端密钥；agent-pilot / quant 的 `install-server.sh`
会自动读取并写入各自 env 的 `Sso__ClientSecret`，后续重复部署不会覆盖。

### 线上验证结论

- 三个服务 `systemctl` 均 active，公网 `/api/health` 均返回 200。
- 默认/演示账号均可通过 SSO 登录；票据重放被拒（无 token 下发）。
- 已有 SSO 会话可免密登录第二个系统；quant 影子账号自动获得 admin 角色。
- Agent Pilot 影子账号自动加入现有项目：默认管理员为 `Admin`，演示账号为 `Member`。

> 代码改动（含本次部署前修复）未提交 Git；按约定仍需人工确认后再提交。
