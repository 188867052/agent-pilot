# Agent Pilot

Agent Pilot 是一套轻量级项目与问题 tracking 系统，包含看板、列表、Backlog、仪表盘、迭代、评论与 Agent 自动工作流，支持通过统一 SSO 登录并在多个站点间切换。

## 功能一览

- **多项目管理**：项目卡片、默认看板列、成员与角色权限（Admin / Member / Viewer）。
- **问题追踪**：看板拖拽排序、全局列表筛选排序分页、评论、附件、迭代与状态流转（草稿 → 待办 → 进行中 → 待发布 → 待验收 → 已关闭）。
- **Agent 自动执行**：按 `autoExecute` 开关自动建分支、提 PR、合并、部署并回填 issue 记录与 test evidence。
- **README 文档**：项目导航栏「设置」旁的 **README** 按钮读取本项目 GitHub 仓库的 `README.md`，并以 Markdown 格式渲染。
- **MCP 服务**：提供 MCP 端点（`POST /api/mcp`，JSON-RPC 2.0 / Streamable HTTP），Agent 可通过 MCP 工具读取与操作项目、看板、issue 与评论；设置页「MCP」菜单可查看接入说明与工具清单。
- **Release 日志 / Agent 处理日志**：全局设置页提供「Release 日志」（发布包大小、起止时间、项目名称）与「Agent 处理日志」（处理时间、Agent 名称、起止时间、项目名称、处理说明）两个日志模块，均支持搜索、排序与分页。

## 技术栈

- 后端：.NET 10 / ASP.NET Core / EF Core / SQL Server (MSSQL)
- 前端：React / TypeScript / Vite / TanStack Query / Vitest
- 部署：Linux systemd 服务（`deploy/deploy.sh`；默认文件级增量发布，只上传变化文件并硬链接复用未变更文件，`--full` 强制整包，详见 `docs/AP-249-incremental-update.md`）

## 本地运行

```bash
# 后端 API
dotnet run --project backend/api/api.csproj

# 前端开发服务器
cd frontend && npm install && npm run dev
```

## MCP 服务（Agent 接入）

Agent Pilot 内置 MCP（Model Context Protocol）服务端，端点：`POST /api/mcp`（Streamable HTTP，JSON-RPC 2.0）。设置页左侧「MCP」菜单可查看同样的接入说明与工具清单。

- **认证**：与 REST API 相同的 `Authorization: Bearer <accessToken>`；工具以 token 所属用户的身份执行，权限遵循项目角色（Viewer < Member < Admin）。
- **协议方法**：`initialize`、`ping`、`tools/list`、`tools/call`（支持批量 JSON-RPC 请求；通知类消息返回 202 无响应体；`GET` / `DELETE /api/mcp` 返回 405）。
- **可用工具**：
  - 查询：`whoami`、`list_projects`、`get_project`、`get_board`、`list_issues`、`get_issue`、`list_comments`、`list_sprints`、`get_dashboard`、`list_issue_history`、`list_agent_activities`
  - 写入：`create_issue`、`update_issue`、`move_issue`、`add_comment`、`report_agent_activity`

MCP 客户端（支持 HTTP MCP 的桌面客户端）配置示例：

```json
{
  "mcpServers": {
    "agent-pilot": {
      "type": "http",
      "url": "https://117.62.207.234:8482/api/mcp",
      "headers": { "Authorization": "Bearer <accessToken>" }
    }
  }
}
```

快速验证：

```bash
curl -s -X POST https://117.62.207.234:8482/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## 测试

```bash
dotnet test backend/tests/api.tests/api.tests.csproj
npm --prefix frontend run typecheck
npm --prefix frontend test -- --run
npm --prefix frontend run test:e2e
```

## 规则与约定

每次代码改动都需遵循仓库根目录的 [instruction.md](https://github.com/188867052/agent-pilot/blob/main/instruction.md)：单 issue 单分支单 PR、squash merge、部署与线上校验通过后更新 issue 状态并追加评论；评论作者统一为 `agent@sso.com`。

### 迁移 once 守卫（AP-355 / AP-372 / AP-375）

`backend/api/Migrations/once/*.sql` 不允许新增字段 / 索引的 SQL（`ALTER TABLE ... ADD`、`CREATE [UNIQUE] [CLUSTERED|NONCLUSTERED] INDEX`、`ALTER INDEX ... ADD/REBUILD/REORGANIZE`）；新增字段 / 索引只能改 `backend/api/Migrations/Tables/<表>.sql`，由 MigrationRunner / SchemaSynchronizer 启动时自动对齐。历史遗留脚本按 `scripts/migrations_once_allowlist.json`（文件名 + sha256）精确豁免。

校验由两处兜底（**不再使用 git 提交钩子**，仓库不内置 pre-commit / hooksPath）：

- **后端单元测试**（主门禁）：`backend/tests/api.tests/MigrationRunnerTests.cs` 的 `OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist`，`dotnet test backend/tests/api.tests/api.tests.csproj` 即执行，build / test 阶段即可发现违规。
- **一键门禁**：`bash scripts/local-check.sh`（第 1 步 `scripts/check_migrations_once.py`，第 3 步 `dotnet test`）；也可单独执行 `python3 scripts/check_migrations_once.py` 全量校验，其 Python 单测在 `scripts/tests/test_check_migrations_once.py`。

远端 `main` 已启用 GitHub Ruleset（AP-375，AP-389 已清理）：只保留 `pull_request`（要求经 PR 合并）+ `non_fast_forward`（禁止强推），**不设 required status checks，也不配置 Admin bypass**——因为 GitHub Actions CI 已移除（AP-373），不再存在服务端自动校验；质量门禁由本地 `scripts/local-check.sh` 执行，合并前请先在本地运行。

> 线上地址：[https://117.62.207.234:8482](https://117.62.207.234:8482)
