# 收支账簿（Ledger）

收支管理 Web 应用，基于 .NET 10 + ASP.NET Core + SQL Server 后端与 React / Vite 前端，支持 JWT 认证、RBAC 权限、Excel 导入与统计。

## 功能

- 账簿收支记录与分类统计
- Excel 导入与导出
- 用户登录、角色与权限管理
- 与 Agent Pilot 看板 LEDGER 同步变更记录

## 项目结构

| 目录        | 说明                                                    |
| ----------- | ------------------------------------------------------- |
| `backend/`  | ASP.NET Core Web API、EF Core 数据访问及幂等 Migrations |
| `frontend/` | React / Vite 前端                                       |
| `deploy/`   | Linux 部署脚本与服务配置                                |
| `tools/`    | 辅助脚本                                                |

## 本地运行

```bash
# 后端 API
dotnet run --project backend/api/api.csproj

# 前端开发服务器
cd frontend && npm install && npm run dev
```

## 开发与约定

- 数据库表结构唯一来源：`backend/api/Migrations/Tables/*.sql`，每次启动幂等执行。
- 新增列、索引或一次性数据修复放在 `backend/api/Migrations/once/`，追加到 `once/_Order.txt`；执行后禁止修改（SHA-256 校验锁定）。
- 代码改动必须走 PR（分支名 `LEDGER-<编号>`，squash merge 标题带编号），禁止直接 push 到 main。
- 详细规则见仓库根目录 `instruction.md` 与 `instruction-*.md`。
