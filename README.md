# Agent Pilot（Jira Lite）

Agent Pilot 是一套轻量级项目与问题 tracking 系统，包含看板、列表、Backlog、仪表盘、迭代、评论与 Agent 自动工作流，支持通过统一 SSO 登录并在多个站点间切换。

## 功能一览

- **多项目管理**：项目卡片、默认看板列、成员与角色权限（Admin / Member / Viewer）。
- **问题追踪**：看板拖拽排序、全局列表筛选排序分页、评论、附件、迭代与状态流转（Draft → To Do → In Progress → Done → Close）。
- **Agent 自动执行**：按 `autoExecute` 开关自动建分支、提 PR、合并、部署并回填 Jira 记录与 test evidence。
- **README 文档**：项目导航栏「设置」旁的 **README** 按钮读取本项目 GitHub 仓库的 `README.md`，并以 Markdown 格式渲染。

## 技术栈

- 后端：.NET 10 / ASP.NET Core / EF Core / SQLite
- 前端：React / TypeScript / Vite / TanStack Query / Vitest
- 部署：Linux systemd 服务（`deploy/deploy.sh`）

## 本地运行

```bash
# 后端 API
dotnet run --project backend/api/api.csproj

# 前端开发服务器
cd frontend && npm install && npm run dev
```

## 测试

```bash
dotnet test backend/tests/api.tests/api.tests.csproj
npm --prefix frontend run typecheck
npm --prefix frontend test -- --run
npm --prefix frontend run test:e2e
```

## 规则与约定

每次代码改动都需遵循仓库根目录的 [instruction.md](https://github.com/188867052/agent-pilot/blob/main/instruction.md)：单 issue 单分支单 PR、squash merge、部署与线上校验通过后更新 Jira 状态并追加评论；评论作者统一为 `agent@sso.com`。

> 线上地址：[http://122.51.32.81:8082](http://122.51.32.81:8082)
