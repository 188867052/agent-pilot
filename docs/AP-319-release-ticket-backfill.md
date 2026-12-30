# AP-319：Release 日志回填 Release 工单（代码修复）

## 1. 问题

管理员评论 2865 指出 `20261230T004536Z` 没有 Release 工单（Release 日志 #86 的「Release 工单」列显示 `—`）。核查发现：

- `ReleaseLogs` 表已有 `ReleaseTicketKey` 列（AP-266），`deploy/deploy.sh` 也支持 `RELEASE_TICKET_KEY` 环境变量；但只有发布时显式传入该变量才会写入，历史发布和未传变量的批次均缺失关联。
- 系统只有 `POST /api/release-logs` 新增接口，**没有修改已登记日志工单字段的入口**，回填只能直连数据库改表，且 `register_release_log.py` 无回填模式。

## 2. 本轮处理（数据回填）

- 通过 MCP `create_issue` 补建 Release 工单 **AP-320**：`Release 20261230T004536Z — Agent Pilot 批次发布（AP-314 / AP-315 / AP-316）`，评论列出本批 3 个工单的 PR、merge commit 与发布信息，保留在草稿列待人工确认（非待办任务）。
- 将 `ReleaseLogs` 中 Id=86（`20261230T004536Z`）的 `ReleaseTicketKey` 回填为 `AP-320`，并通过 `GET /api/release-logs?search=20261230T004536Z` 读回确认。

## 3. 代码修复（本分支 AP-319，autoExecute=false）

1. `ReleaseLogService`：抽出 `NormalizeTicketKey`（大写、格式与长度校验，新增与回填共用），新增 `UpdateTicketKeyAsync(int id, string? ticketKey, CancellationToken)`；修改 `ReleaseLog` 实体后 `SaveChangesAsync` 自动失效 `CacheScopes.Logs` 读缓存。
2. `ReleaseLogsController`：新增 `PUT /api/release-logs/{id}/ticket`（请求体 `{"releaseTicketKey": "AP-320"}`，传 `null` 可清空），不存在返回 404，格式错误返回 400。
3. `deploy/register_release_log.py`：新增 `--update-log-id <id>` + `--ticket-key <KEY>` 回填模式，调用上述接口；同时移除 `ssl_unverified=args.insecure or True` 的恒真冗余表达式。
4. `backend/tests/api.tests/Ap319ReleaseTicketBackfillTests.cs`：覆盖归一化、查询/搜索生效、清空、非法编号 400、缺失日志 404。

## 4. 验证

- `dotnet test backend/tests/api.tests/api.tests.csproj -c Release`：全部通过（含新增 2 例）。
- `python -m py_compile deploy/register_release_log.py`：通过。
- `autoExecute=false`：仅建分支 + PR，不合并、不部署；待管理员决定是否合并并纳入批次发布。
