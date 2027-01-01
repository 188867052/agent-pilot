# 云算力平台（Cloud）

云算力平台 Web 应用，基于 .NET 10 / ASP.NET Core Web API + SQL Server 与 React / Vite 前端，提供算力资源管理、订单与后台管理能力。

## 功能

- 算力资源目录与实例管理
- 用户注册登录、JWT 访问令牌与权限控制
- 管理后台与 Swagger API 文档
- 幂等数据库迁移与 Release 执行记录

## 项目结构

| 目录                       | 说明                                                             |
| -------------------------- | ---------------------------------------------------------------- |
| `server/`                  | ASP.NET Core Web API、EF Core Migrations（`Tables/` 与 `once/`） |
| `web/`                     | React / Vite 前端                                                |
| `publish/`                 | 发布产物                                                         |
| `deploy.sh` / `migrate.sh` | 部署与迁移脚本                                                   |

## 本地运行

```bash
# 后端 API
dotnet run --project server/Cloud.Api.csproj

# 前端开发服务器
cd web && npm install && npm run dev
```

## 开发与约定

- 数据库表结构唯一来源：`server/Migrations/Tables/*.sql`，每次 release 全量幂等执行。
- 新增列、索引或数据修复放在 `server/Migrations/once/` 并追加到 `once/_Order.txt`；执行后禁止修改（SHA-256 校验锁定）。
- 代码改动必须走 PR（分支名 `CLOUD-<编号>`，squash merge 标题带编号），禁止直接 push 到 main。
- 详细规则见仓库根目录 `instruction.md` 与 `instruction-*.md`。
