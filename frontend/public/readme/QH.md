# QuantHub Data Platform

一个面向量化研究的数据产品网站 MVP，包含 React 前端、ASP.NET Core Web API 和 SQLite 数据库。视觉与信息架构参考了数据目录类产品，但使用独立品牌、文案和页面素材。

> 当前行情数据是用于展示结构和 API 工作流的模拟样本，不是真实行情，也不应作为投资依据。项目不包含真实数据源授权、在线支付、邮件验证或生产级账户管理。

## 项目结构

```text
backend/api/            ASP.NET Core 10 Web API、EF Core 数据访问及 Migrations 脚本
frontend/               React、Vite、响应式网站
```

## 功能

- 首页、数据目录搜索与市场筛选、数据集详情和字段字典
- JSON/CSV 行情样本查询与 CSV 下载
- API 接入文档、研究指南、方案介绍
- 购买页：量化数据 / API 双 Tab 方案卡、80 项单项数据目录（搜索、分类筛选、明细弹窗）、购物车实时核价、结算页与演示订单
- 账户页订单记录；已购商品拦截、套餐升级时自动抵扣已购单项金额
- 邮箱注册和登录，PBKDF2 密码哈希，JWT 访问令牌
- 顶栏账户下拉菜单（账户中心 / 我的订单 / 修改密码 / 退出登录）、独立的「我的订单」页面与修改密码弹窗
- 管理后台「订单管理」页（需 `orders.manage` 权限）：按订单号/邮箱搜索、按状态筛选，并可将当前筛选下的全部订单导出为 Excel（`.xlsx`，含「订单列表」与「商品明细」两个工作表）
- 管理后台「数据库浏览」页（需 `database.view` 权限）：只读查看所有数据表，支持表名搜索、字段搜索、分页与列排序；敏感字段自动脱敏，并可将当前表按搜索词与排序列导出为 Excel（`.xlsx`，单次最多 50,000 行，超出时截断并提示）
- 管理员可创建角色、配置权限，并为用户分配角色；客服权限可用于处理客户工单
- 所有 `/api` 请求自动写入 `ApiLogs` 日志表；管理后台「API 日志」页提供统计、检索、筛选、排序、分页、详情与清理（需 `logs.manage` 权限）
- 管理后台「用户登录记录」页检索成功/失败的登录尝试，支持按邮箱、IP、客户端和日期搜索（需 `logs.manage` 权限）
- 管理后台「系统监控」页（需 `system.monitor` 权限）：每 2 秒采样 CPU、内存、网络吞吐，展示趋势图、网卡累计流量、SQLite 主文件/WAL/SHM 大小与磁盘容量
- 管理后台「Release 执行记录」页（需 `releases.view` 权限）：按批次查看每次发布/启动执行的 SQL 脚本、状态、耗时与校验和
- 管理后台「百度网盘链接」页（需 `netdisk.manage` 权限）：维护分享链接与提取码、分类、文件大小、过期时间、访问人数上限、排序与启停状态；支持搜索筛选排序、一键复制（仅链接+提取码）、**手动检测链接是否可以打开并标记「是否已失效」**，打开链接计入访问人数，达到上限/过期/停用/已失效后拒绝访问
- 每次启动执行幂等表定义脚本和种子脚本，并通过一次性脚本日志管理迁移和演示数据
- Vite 本地开发服务器代理 API 请求

## 本地运行

需要 .NET 10 SDK 和 Node.js 20.19+（或 22.12+）。本地开发与云端演示统一使用 SQLite，默认数据库文件 `qdcdata.db` 位于启动目录，并已通过 `.gitignore` 排除，不会提交到仓库。

打开两个 PowerShell 终端，并在两个终端中先进入项目目录：

```powershell
Set-Location D:\repos\quant
```

第一个终端启动 API：

```powershell
$env:Bootstrap__AdminEmail = "admin@example.com"
dotnet run --project .\backend\api\api.csproj
```

将 `Bootstrap__AdminEmail` 设置为需要授予管理员的账户邮箱。该邮箱注册后会自动获得管理员角色；若账户已存在，API 下次启动时会完成授予。初始化只执行一次，之后可在网站管理后台调整用户角色，不会在每次启动时重新覆盖。

第二个终端启动 React 开发服务器：

```powershell
Set-Location .\frontend
npm install
npm run dev
```

浏览器打开 `http://localhost:5173`。Vite 会将 `/api` 请求代理到 `http://localhost:5081`。API 启动时会按 `backend/api/Migrations/Tables/_Order.txt` 执行表定义脚本，并按 `backend/api/Migrations/once/_Order.txt` 执行尚未应用的一次性脚本。

## 自动化测试

后端（xUnit，覆盖限流、接口目录/独立表 schema、AutoMapper 映射与枚举契约）：

```powershell
dotnet test .\backend\tests\api.tests\api.tests.csproj
```

前端（Vitest + Testing Library，覆盖 `useAdminList` 与 `api.js`）：

```powershell
Set-Location .\frontend
npm install
npm test
```

## 数据库脚本

每个脚本目录下用 `_Order.txt` 列出执行顺序（下划线前缀使其在按文件名排序时固定在端点，便于查找）；每行一个脚本名，`#` 开头为注释，未列出的 `*.sql` 会按文件名顺序追加并给出警告。

- `backend/api/Migrations/Tables/`：每张表一个 SQL 文件，每次 API 启动（包括发布重启）都会执行。表结构和基础数据必须幂等；执行顺序由 `_Order.txt` 控制。数据集目录信息在 `DataSets.sql` 中同步；`Orders.sql` / `OrderItems.sql` 分别创建订单主表与明细表，`ApiLogs.sql` 创建 API 调用日志表，`BaiduPanLinks.sql` 创建百度网盘分享链接表。
- `backend/api/Migrations/Seeds/`：每次启动执行的幂等数据种子脚本（先清理再插入），由 `_Order.txt` 控制顺序；角色、权限及其映射在 `Rbac_seed.sql` 中维护。
- `backend/api/Migrations/once/`：只执行一次的 SQL 文件，仅用于无法由表脚本自动完成的一次性数据迁移。新增脚本并追加到 `_Order.txt`；不要修改已经执行过的脚本。当前保留 `Offers_init.sql`（商品方案与分类数据种子）和 `SyncJobs_stagger_daily_run_at.sql`（旧任务调度时间错峰）。
- `SchemaSynchronizer` 以 `Tables/*.sql` 为唯一 schema 来源，在表脚本执行后自动把线上库对齐到脚本定义：新增列、创建/重建/删除索引。列的 rename/delete 不做自动推断，需手写 once 脚本。所有 DDL 以 `ScriptType=Schema` 记入日志。设计约定见根目录 `instruction-database.md`（数据库专项）及 [指令索引](./instruction.md)。
- `backend/api/Migrations/Tables/__MigrationLogs.sql` 创建 `__MigrationLogs`。执行器记录脚本类型、名称、SHA-256、状态、耗时、错误信息和批次；已执行的一次性脚本若校验和变化，API 会报错而不会静默重跑。
- 旧版 `QdcDataScriptLog` 中的执行记录会导入新日志表，旧表保留。脚本失败会记录失败状态并使 API 启动失败。

## API 示例

列出数据集：

```http
GET /api/datasets?q=日线&market=A%20股
```

查询行情记录：

```http
GET /api/datasets/cn-daily/records?symbol=600519.SH&from=2025-12-08&to=2025-12-12
```

导出 CSV：

```http
GET /api/datasets/cn-daily/records?format=csv&limit=100
```

### 百度网盘链接管理（需 `netdisk.manage` 权限）

管理后台 `/admin/netdisk` 使用以下接口；分享链接只接受 `pan.baidu.com` / `yun.baidu.com` 的 `/s/`、`/share/` 或带 `surl` 参数的地址，链接中的 `pwd` 参数会自动解析为提取码，存储时规范化到 `ShareUrl`，响应中的 `shareLink` 会重新拼上 `pwd` 参数便于直接分享。

```http
GET    /api/admin/netdisk-links?page=1&pageSize=20&search=&category=&status=enabled&sortBy=time&sortDir=desc
GET    /api/admin/netdisk-links/{id}
POST   /api/admin/netdisk-links
PUT    /api/admin/netdisk-links/{id}
DELETE /api/admin/netdisk-links/{id}
POST   /api/admin/netdisk-links/{id}/toggle   {"isEnabled": false}   # 省略 body 则切换当前状态
POST   /api/admin/netdisk-links/{id}/copy                            # 仅返回链接 + 提取码的分享文本
POST   /api/admin/netdisk-links/{id}/visit                           # 访问人数 +1，校验过期时间/人数上限/启停/失效
POST   /api/admin/netdisk-links/{id}/check                          # 手动检测链接是否可以打开并写入检测结果
```

`visitLimit` 为访问人数上限（0 表示不限制），`expireAtUtc` 为过期时间（留空永久有效）。`/copy` 只返回 `shareLink` 与 `text`（链接 + 提取码，不含标题、不计数）；`/visit` 才计入访问人数，链接停用、已失效、已过期或达到上限时返回 400，成功后返回可打开的 `shareLink`。`/check` 由服务端真实请求百度网盘分享页：404 或命中「页面不存在 / 分享已取消 / 链接已失效」等文案标记为 `invalid`（`isInvalid=true`），跳转到 `/share/init`「请输入提取码」页标记为 `valid`，反爬验证页、5xx、超时等记为 `unknown`，结果写入 `IsInvalid` / `CheckStatus` / `CheckMessage` / `CheckHttpStatus` / `LastCheckedAtUtc` 并展示在列表；修改分享链接或提取码会清空旧检测结果，需重新检测。检测不计入访问人数。列表响应包含 `items`、`total`、`sortBy`、`sortDir`、`stats`（总数/启用/停用/过期/累计访问人数/已达上限数/已失效数/分类数）与 `categories`（分类及数量）；`status=full` 筛选已达上限、`status=invalid` 筛选已失效，`sortBy=visits` 按访问人数排序、`sortBy=check` 按最后检测时间排序。权限由 `Seeds/Rbac_seed.sql` 维护，admin 角色自动获得全部权限。

### 数据同步统计（需 `sync.manage` 权限）

管理后台 `/admin/sync` 的表格上方有「数据统计」区，数据来自：

```http
GET /api/admin/sync/stats
```

端点聚合返回任务总数/启用/停用/运行中、运行记录总数与成功/失败/运行中/手动/定时次数、累计影响行数、最近运行时间与任务、13 个基础数据集各自的行数（含表名、最近运行状态、上次影响行数）与累计数据行数。页面以 4 张统计卡 + 数据集条数明细展示，随页面 12 秒自动刷新一起更新。

### 基础数据 API（可在 `/docs` 在线调用）

`GET /api/docs/apis` 返回 13 个基础数据接口的文档（输入参数、输出字段、落表、Tushare 官方文档链接），来源为 `TushareDatasetCatalog`，与管理后台「数据监控」详情页完全一致。每个数据集对应一个公开只读查询端点：

```http
GET /api/data/stock_basic/records?ts_code=600519.SH&limit=20
GET /api/data/trade_cal/records?exchange=SSE&start_date=20260101&end_date=20261231&limit=50
```

查询参数只接受该接口文档中声明的输入字段（白名单），`start_date` / `end_date` 作用于数据集的日期列，`limit` 范围 1–200（默认 20）。响应形如 `{ code, msg, data: { fields, items, count, total, hasMore } }`，并附带 `key`、`apiName`、`table`、`elapsedMs`。`/docs` 页提供接口目录与「在线调用测试」面板：选择接口、填写参数即可发起真实请求并查看状态码、耗时、数据表格与 JSON 响应，无需 API Key 或登录。

认证端点：`POST /api/auth/register` 和 `POST /api/auth/login`。注册密码要求至少 10 个字符。认证成功后返回有效期 8 小时的 JWT。`GET /api/auth/me` 返回当前用户角色与有效权限。管理接口包括 `/api/admin/roles`、`/api/admin/permissions`、`/api/admin/users`、`/api/admin/tickets`、`/api/admin/orders`、`/api/admin/logs`、`/api/admin/login-records`、`/api/admin/system` 和 `/api/admin/releases`；授权由 API 根据数据库内角色权限实时检查。

API 日志管理端点（需 Bearer Token 与 `logs.manage` 权限）：

```http
GET    /api/admin/logs?page=1&pageSize=20&method=GET&result=failed&search=/api/offers&from=2026-12-01&to=2026-12-16&sortBy=duration&sortDir=desc
GET    /api/admin/logs/{id}                        # 单条日志详情
DELETE /api/admin/logs/clear?olderThanDays=30      # 清理 N 天前日志，0 表示全部
GET    /api/admin/login-records?search=example.com&page=1&pageSize=20&result=failed
```

每次 `/api` 请求都会由中间件记录方法、路径、路由模板、状态码、耗时、用户、IP、User-Agent 与请求体（密码、令牌等敏感字段自动替换为 `***`），写入 `ApiLogs` 表。列表响应附带调用总数、失败数、平均耗时、今日调用与热门接口统计。

列表支持 `sortBy`（`time`、`duration`、`status`、`method`、`path`、`user`、`ip`）与 `sortDir`（`asc` / `desc`）；默认按请求时间降序，未知值回退默认。所有排序都以日志 Id 作为稳定次级键，保证翻页不重复、不漏行。管理后台可点击表头切换排序，也可用「排序 / 顺序」下拉选择（移动端同样可用）。

系统监控端点（需 Bearer Token 与 `system.monitor` 权限）：

```http
GET    /api/admin/system
```

`SystemMetricsService` 作为后台服务每 2 秒采样一次并保留最近 60 个点：Linux 读取 `/proc/stat`、`/proc/meminfo`、`/proc/net/dev`，Windows 使用 `GetSystemTimes`、`GlobalMemoryStatusEx` 与网卡统计。响应含 CPU（整机与进程）、内存、网络实时速率与累计流量、各网卡明细、SQLite 主文件/WAL/SHM 大小、磁盘容量与历史采样点；数据库文件路径由连接串解析，容器虚拟网卡已排除以避免重复计数。

Release 执行记录端点（需 Bearer Token 与 `releases.view` 权限）：

```http
GET    /api/admin/releases?page=1&pageSize=20&batchId=&scriptType=Init&status=Applied&search=&sortBy=time&sortDir=desc
GET    /api/admin/releases/{id}          # 单条执行记录详情
```

数据来自 `MigrationRunner` 维护的 `__MigrationLogs` 表（只读）。列表返回分页明细、按 8 项统计的总览、以及最近 60 个 release 批次的汇总（脚本数、成功/失败数、总耗时、涉及类型）；支持按批次、脚本类型、状态、关键字筛选，以及时间/耗时/状态/脚本名/类型/批次排序。管理后台 `/admin/releases` 可点击批次卡片筛选，并查看校验和与错误信息。

点击顶栏用户名会展开账户下拉菜单，从中可进入账户中心、我的订单页面（`GET /orders` 路由）、打开修改密码弹窗或退出登录；账户页的「修改密码」按钮可直接打开同一个弹窗。

修改密码端点：`PUT /api/auth/password`（需 Bearer Token），请求体为 `{"currentPassword":"...","newPassword":"...","confirmPassword":"..."}`。新密码至少 10 个字符且不能与当前密码相同。成功后返回新的访问令牌：JWT 内含密码哈希指纹，旧令牌会立即失效，其他设备需重新登录。

购买相关端点（均为演示数据，不接入支付）：

```http
GET  /api/offers                 # 方案、单项数据目录与分类
POST /api/orders/quote           # {"offerIds":["pkg_core","of_stocks"]} 核价，含已购拦截与抵扣
POST /api/orders                 # 创建演示订单（需 Bearer Token）
GET  /api/orders                 # 我的订单（需 Bearer Token）
```

`POST /api/orders/quote` 可匿名调用；登录后返回的 `creditAmount` 会把账号已购买的单项数据金额从方案价中扣除。订单保存在 `Orders` / `OrderItems` 表中，状态 `Confirmed` 仅表示演示订单已生成。

管理后台「订单管理」页（`/admin/orders`，需 `orders.manage` 权限）的「导出 Excel」按钮会按当前搜索词与状态筛选导出全部订单（不受分页限制）：

```http
GET /api/admin/orders/export?status=Confirmed&search=customer@example.com
```

该端点需要 Bearer Token，直接返回 `.xlsx` 文件（`Content-Disposition` 带文件名 `订单-yyyyMMdd-HHmm.xlsx`）。工作簿包含两个工作表：「订单列表」一行一单，列为订单号、客户邮箱、状态、商品项数、商品明细、原价、抵扣、实付、下单时间（北京时间）；「商品明细」一行一个订单商品，含订单号、客户邮箱、下单时间、商品编号、商品名称、类型与单价。金额与时间写入为 Excel 数值/日期格式并带格式、冻结首行与自动筛选；筛选结果为空时仍返回仅含表头的文件。

### 数据库浏览与导出（需 `database.view` 权限）

管理后台 `/admin/database` 使用以下只读接口（只执行 SELECT / PRAGMA，表名经白名单校验）：

```http
GET /api/admin/database/tables
GET /api/admin/database/tables/{tableName}/rows?search=&sortBy=&sortDir=&page=1&pageSize=20
GET /api/admin/database/tables/{tableName}/export?search=&sortBy=&sortDir=
```

`rows` 响应包含 `tableName`、`columns`、`rows`、`total`、`page`、`pageSize`、`totalPages`。`export` 返回 `.xlsx` 文件（文件名 `{表名}-yyyyMMdd-HHmm.xlsx`），沿用页面相同的搜索、排序、敏感字段脱敏（如 `PasswordHash`、`Token` 及 `SystemVariables` 中 `IsSecret=1` 的 `VariableValue`）与时间显示规则；整数/浮点数写为 Excel 数值，BLOB 以 `<binary N bytes>` 占位。单次最多导出 50,000 行，超出时按当前排序截断，响应头 `X-Export-Rows`（实际导出）、`X-Export-Total`（匹配总数）、`X-Export-Limit`（上限）与 `X-Export-Truncated`（是否截断）供前端提示；匹配为空时仍返回仅含表头的文件。

## 部署到腾讯云 Linux 主机

Windows 上需安装 Node.js 20.19+/22.12+、.NET 10 SDK 和 OpenSSH Client，并确认服务器 ED25519 主机密钥已验证并加入 `known_hosts`。然后在仓库根目录运行：

```powershell
.\deploy\deploy.ps1
```

如果 PowerShell 执行策略阻止脚本，可仅对这次运行使用进程级策略，不会更改系统设置：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\deploy.ps1
```

脚本会构建 React、发布 Linux x64 自包含 API、通过 SCP 上传，并在腾讯云主机配置 `qdcdata` systemd 服务和持久化 SQLite 数据库。SSH 密码由 OpenSSH 交互询问，不保存在脚本中；推荐配置 SSH 公钥登录。

需要在 Git Bash / CI 中非交互部署时，可使用等价脚本并通过环境变量传入密码（密码不写入仓库）：

```bash
DEPLOY_PASS='<ssh 密码>' bash ./deploy/deploy.sh
```

`deploy.sh` 支持 `DEPLOY_SERVER`、`DEPLOY_USER`、`DEPLOY_SSH_PORT`、`DEPLOY_HTTP_PORT` 覆盖默认值。

默认访问地址为 `http://agentpilot.ink:8080`。请在腾讯云安全组中允许公网入站 TCP 8080。服务器上的 SQLite 数据文件为 `/var/lib/qdcdata/qdcdata.db`；JWT 密钥在首次部署时于服务器生成并保存在 `/etc/qdcdata/qdcdata.env`。该服务器仅使用 SQLite 进行轻量演示部署。

Swagger UI 地址为 `http://agentpilot.ink:8080/swagger`，OpenAPI JSON 地址为 `http://agentpilot.ink:8080/swagger/v1/swagger.json`。

当前示例站点只启用 HTTP，没有 TLS。配置域名和 HTTPS 之前，不要在登录/注册页面输入真实或重复使用的密码。

## 配置与上线注意事项

- 生产环境通过 systemd 设置 `Database__Provider=Sqlite`，数据库文件存放在 `/var/lib/qdcdata/qdcdata.db`；本地开发同样使用 SQLite。切勿将演示 SQLite 方案视作高并发生产数据库。
- `appsettings.Development.json` 中的 JWT key 仅供本地开发使用；生产环境通过环境变量或密钥管理系统设置至少 32 字节的 `Jwt__Key`。
- 首次管理员通过环境变量 `Bootstrap__AdminEmail` 配置；在服务器环境文件中设置该邮箱后重启 API。完成一次初始化后，可在管理后台分配其余账户和权限。
- 登录令牌目前保存在浏览器 `localStorage`；已支持登录后自助修改密码，上线前仍应评估改用安全的 HttpOnly Cookie、限流、邮箱验证、密码找回和账户审计。
- 样本记录为静态模拟数据。接入市场数据前，确认授权、数据口径、复权策略和更新 SLA。
- 购买页与结算页的价格、套餐权益、订单均仅用于演示：不接入支付、不发货、不分配后台权限，也不会产生扣款。商品目录由 `backend/api/Models/OfferCatalog.cs` 定义，是服务端核价的唯一价格来源。
