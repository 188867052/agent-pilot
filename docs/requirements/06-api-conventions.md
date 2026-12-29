# 6. 接口通用规范

### 6.1 认证

- 登录：`POST /api/auth/login`（`email/password`）→ 返回 JWT `accessToken`；生产统一经 SSO：`POST https://117.62.207.234:8483/api/auth/login`（`email/password/clientId/redirectUri`）→ 返回 `redirectUrl`（含 ticket）→ 访问 `redirectUri` 完成换票，得到 `accessToken`（平台）或 `folio_token` Cookie（Folio）。
- 携带：`Authorization: Bearer <accessToken>`；附件下载在 `<img>` 场景支持 `?token=<accessToken>`。
- 有效期：8 小时；服务端 `ClockSkew` 30 秒；未认证返回 401，无权限返回 403。
- 登录限流：按 TCP 对端 IP，默认每分钟配额（`AgentPilot:LoginPermitPerMinute`），超限 429 `{"message":"请求过于频繁，请稍后再试。"}`。

### 6.2 响应与错误

- 成功：JSON（`200/201`）或 `204`；日期为 ISO 8601 UTC。
- 业务/校验错误：HTTP 4xx/5xx + `{"message":"..."}`（由 `UseDomainExceptions` 统一映射：404 不存在、403 无权限、400 参数错误、409 冲突）。
- 条件请求：支持 `ETag` / `If-None-Match`，未变更返回 304（如项目列表）。
- 链路追踪：响应头 `X-Correlation-Id`（透传或生成），日志与报错可据此检索。

### 6.3 分页、排序、筛选

- 通用参数：`page`（从 1 开始）、`pageSize`（列表默认 20/50，最大 100~200，以各接口为准）、`search`、`sortBy`、`sortDir`（asc/desc）；
- 分页响应：`{ items, total, page, pageSize, totalPages }`；性能页额外有 `summary`、`slowRequests`、`truncated`。

### 6.4 MCP 端点

- `POST /api/mcp`（单请求 ≤1MB），`GET`/`DELETE` 返回 405；详见第 7 节。
