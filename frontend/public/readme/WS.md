# Workspace

带 Web 管理界面的定时任务服务。架构参考 `D:\repos\quant`，内置任务 `AutoProcessCJ`（自动处理逐笔成交）逻辑移植自 `D:\repos\CommandLineTool\...\AutoProcessCJJobService.cs`。

## 功能

- .NET 10 Web API + EF Core + SQL Server，前端 React + TypeScript + TanStack Query。
- 后台管理：任务启停、Cron 编辑（北京时间）、立即运行、停止、重试、运行记录与结构化日志。
- RBAC 权限：`jobs.view`（只读）/ `jobs.manage`（管理）。
- 运行参数（下载目录、同步盘目录、7-Zip 路径）可在 UI 中修改，无需改配置文件。
- `Tables/*.sql` 为表结构唯一来源，启动时自动迁移与 schema 对齐，全部脚本写入 `__MigrationLogs`。

## 目录

```
backend/api/                  API 服务（Program 分文件、Controllers、Services/Jobs、Migrations）
backend/tests/                xUnit 测试
frontend/                     React 管理后台
deploy/                       发布脚本
instruction*.md               模块约定
```

## 本地运行

```bash
# 方式一：API 同时托管前端（先构建前端）
cd frontend && npm install && npm run build
cd ../backend/api && dotnet run
# 浏览器打开 http://localhost:5088

# 方式二：前后端分离开发
cd backend/api && dotnet run          # http://localhost:5088
cd frontend && npm install && npm run dev  # http://localhost:5173，/api 自动代理
```

初始管理员账号：`admin@workspace.local` / `123`（生产环境请通过 `Bootstrap__AdminPassword` 修改）。

## AutoProcessCJ 任务

- JobKey：`AutoProcessCJ`；显示名：自动处理逐笔成交。
- Cron：`*/5 15-23 * * *`（北京时间，15:00–23:55 每 5 分钟）。
- 行为：检查当天 7z 下载文件 → 校验体积 0.3GB~2GB → 解压 → 删除 `*.txt` → 以非固实 `-mx=5` 重新压缩 → 移动到百度同步盘对应年月目录。
- 若同步盘目标文件已存在或当天下载文件不存在，则跳过并记录日志。

## 验证

```bash
cd backend && dotnet test tests/Workspace.Api.Tests/Workspace.Api.Tests.csproj
cd ../frontend && npm test && npm run typecheck && npm run build
```

生产部署前请设置 `Jwt__Key`、`Bootstrap__AdminPassword` 等环境变量，详见 [instruction-deployment.md](./instruction-deployment.md)。
