# AP-296 优化调研报告：五个方向的现状盘点与改进建议

- 调研日期：2026-12-29
- 调研对象：Agent Pilot（`188867052/agent-pilot` main @ `7907b97`，线上 https://117.62.207.234:8482）
- 数据窗口：线上 `/api/performance?range=24h`、`/api/logs`（24h 共 85,800 条调用样本）、`/api/system/metrics`，以及工单附件截图 1233 / 1234
- 代码规模：后端 API 101 文件约 1.2 万行（测试 41 文件约 6,500 行）；前端 `src` 92 文件约 1.4 万行（测试 87 文件约 7,650 行）；`frontend/src/styles.css` 单文件 5,317 行

## 0. 执行摘要

线上 24 小时共 85,799 次 API 调用，失败 297 次（0.35%），平均 22.3ms、P50 4ms、P95 70ms、P99 193ms，整体健康；但存在 18 次 ≥1s 的慢调用（最慢 387.4 秒），且几乎全部来自 `/api/workbuddy/send`。结合代码与界面截图，建议按以下优先级推进：

| 优先级 | 方向 | 事项 | 理由（证据） |
| --- | --- | --- | --- |
| P0 | 稳定性 / 性能 | `/api/workbuddy/send` 改异步任务，避免同步长请求占线程 | 24h 23 次调用平均 31.8s、P95 112s、最长 387s，4 次失败 |
| P0 | 性能 | `/api/performance` 聚合下推到 SQL 或预聚合，不再一次读 20 万行到内存 | 接口 P95 387ms；`ApiPerformanceService.MaxSample = 200_000`，日志只增不减 |
| P0 | 监控 | 补告警：慢调用、失败率、日志队列丢弃、磁盘/数据库增长、服务重启 | 目前只有页面可看，无主动告警；队列满 `DropOldest` 静默丢日志 |
| P1 | 数据治理 | API 日志自动保留策略 + 冷热分离；MCP 请求/响应正文（≤64K/次）不要长期堆在同一张表 | 24h 新增约 8.6 万行；线上 DB 数据 478MB、事务日志 612MB（LDF > MDF） |
| P1 | 前端 UI | 全局 issue 列表筛选区窄屏溢出（附件 1233），改为可折叠筛选 + 两行栅格 | 一屏 8 个控件；5,317 行 CSS 仅 10 个 `@media` 断点 |
| P1 | 状态流转 | 状态字典、显示名、显隐配置收敛为单一来源；长任务活跃判定纳入 Agent 心跳 | AP-284/AP-294 返工均源于多处配置耦合；3 小时自动回退只看 `UpdatedAtUtc` |
| P1 | 安全 | `/api/mcp` 与附件上传补限流/配额，附件加大小与类型校验 | 当前仅登录接口有速率限制；附件直接存 `VARBINARY(MAX)` 无显式上限 |
| P2 | 前端体验 | 拆大组件、统一错误边界与 toast、补骨架屏与无障碍 | `IssuePage.tsx` 1,241 行、`GlobalSettingsPage.tsx` 616 行 |
| P2 | 部署 | 部署失败自动回滚、CI 化、发布日志自动登记 | 现为本地脚本直连生产，健康检查失败无自动回滚 |

## 1. 方向一：前端 UI 美化与交互体验

### 1.1 现状与证据

- 附件 1233（全局「所有项目的 issue」列表）：筛选区把搜索框、项目、类型、优先级、状态、负责人、排序、每页等 8+ 个控件平铺在同一行，在 1304px 宽截图中右侧即被裁切，仅「清空筛选」换到第二行，视觉拥挤且信息层级弱。
- 附件 1234（AP-295 详情页）：列表显示「待发布」而详情状态下拉显示「草稿」。根因已在 AP-294 修复——详情页下拉此前复用了看板「状态卡片显示设置」的 `enabled` 隐藏开关，把已隐藏的状态从 `<option>` 中过滤掉，导致 `<select>` 回退显示第一个选项「草稿」。这暴露的是**配置联动类视觉回归**，不是单点样式问题。
- 样式集中在单文件 `frontend/src/styles.css`（5,317 行），但媒体查询仅 10 个（1100/1080/720/680/1500/1440/1380/1280 等零散阈值），且存在 198 处硬编码十六进制色值与 1 处 `!important`，主题（含深色）难以一致演进。
- 构建产物：`index-*.js` 约 300KB、`rich-text-editor-*.js` 约 420KB、`xlsx.min-*.js` 约 862KB（已按需动态加载，不占首屏）、CSS 约 77KB；代码分包合理，但单页组件过大：
  - `pages/IssuePage.tsx` 1,241 行、`pages/GlobalSettingsPage.tsx` 616 行、`pages/AllIssuesPage.tsx` 528 行、`pages/BacklogPage.tsx` 526 行；
  - 详情页同时承载编辑、自动保存草稿、关联工单、评论、附件、历史等多套状态。

### 1.2 问题清单与建议

1. **筛选区溢出（P1）**
   - 建议：筛选区改为「关键字 + 常用筛选（项目/状态/负责人）」一行，其余收进「更多筛选」抽屉或第二行栅格；每个 `MultiSelect` 设 `min-width: 0; flex: 1 1 160px` 允许收缩换行；<1280px 时降级为折叠按钮，显示当前已选条件数。
   - 验收：1280/1440/1920 宽度下无横向滚动，已选条件以 chip 展示且可单个移除。
2. **设计令牌统一（P1）**
   - 建议：把间距、圆角、字号、语义色收敛到 `:root` 变量（现有 `--primary/--border-strong` 等已起步），逐步替换 198 处硬编码色值；补一套 `prefers-color-scheme: dark` 映射。补齐 1024/768/480 三档断点。
3. **拆大组件（P2）**
   - `IssuePage` 按「状态区 / 属性区 / 评论列表 / 附件区 / 历史区」拆子组件与 hook（如 `useIssueAutoSave`、`useIssueAttachments`），单文件控制在 400 行内；`GlobalSettingsPage` 的各设置页签同理。
4. **交互反馈与可达性（P2）**
   - `lib/query-client.ts` 全域 `retry: false` 且无全局错误提示，接口失败表现为局部 alert 或空列表；建议加全局 Toast + ErrorBoundary，展示 `X-Correlation-Id` 便于报障。
   - 列表/看板首屏加骨架屏；对话框已有 `Modal`，但需统一 `focus trap`、Esc 关闭、`aria-modal`；表格排序表头补 `aria-sort`。
   - 统一空状态与错误态（图标 + 一句原因 + 重试按钮），减少只有一行灰字的空态。

## 2. 方向二：后端接口、SQL 与缓存性能

### 2.1 线上实测（近 24 小时）

| 指标 | 数值 |
| --- | --- |
| 调用总数 / 失败数 | 85,799 / 297（0.35%） |
| 平均 / P50 / P95 / P99 | 22.3ms / 4ms / 70ms / 193ms |
| 最大耗时 | 387,401ms |
| ≥1000ms 慢调用 | 18 次 |
| 上线时长（采样时） | 206s（刚完成部署重启） |
| CPU / 内存 | 2.1% / 45.7%；进程常驻约 338MB |
| 数据库文件 | 数据 478MB，事务日志 612MB |

耗时最高的接口：

| 接口 | 调用数 | 失败 | 平均 | P95 | 最大 |
| --- | --- | --- | --- | --- | --- |
| `POST /api/workbuddy/send` | 23 | 4 | 31,756ms | 112,035ms | 387,401ms |
| `GET /api/performance` | 41 | 0 | 247.8ms | 387ms | 458ms |
| `GET /api/logs` | 153 | 0 | 132.2ms | 235ms | 971ms |
| `POST /api/issues/{id}/comments` | 19 | 0 | 58.8ms | 298ms | 298ms |
| `POST /api/issues/{id}/attachments` | 143 | 0 | 59.6ms | 262ms | 431ms |
| `GET /api/issues/{id}/related` | 774 | 1 | 87.8ms | 168ms | 905ms |
| `GET /api/projects/{key}` | 3,487 | 3 | 31.9ms | 182ms | 712ms |

### 2.2 问题与建议

1. **`/api/workbuddy/send` 同步长调用（P0）**：最长 387 秒仍返回 200，说明服务端同步等待外部 Open Platform 的响应或本地任务回执（`WorkBuddyOpenPlatformService.cs` 1,271 行）。在 Kestrel 线程池里长时间挂起会拖累其他请求，并可能触发反代超时。建议改为「创建本地任务即返回 202 + taskId，由后台队列执行，前端/Agent 轮询或回调」，并给外部调用设明确超时、重试与熔断。
2. **`/api/performance` 内存聚合（P0）**：`ApiPerformanceService` 先 `Take(MaxSample)`（`MaxSample = 200_000`）把 24h 全部明细读进内存，再在内存里排序算 P50/P95/P99 与按路径分组，日志越大越慢（当前 41 次调用平均 248ms）。建议：
   - 用 SQL 聚合（`COUNT/AVG/MAX`、`PERCENTILE_CONT` 或分组后分页）替代全量拉取；或
   - 增量预聚合到小时级统计表（method+route 维度计数、耗时直方图/桶），页面只读预聚合结果；
   - 慢请求 Top10 保留明细查询即可。
3. **日志表增长与 LDF 膨胀（P1）**：
   - `ApiLogs` 24h 新增约 8.6 万行，目前只有手动 `DELETE /api/logs` 清理，无定时保留期；
   - `ApiLog` 在同表内存放最多 64K 的 `RequestBody` 与 `ResponseBody`（仅 MCP 请求），行宽大、页分裂多；
   - 线上数据 478MB、事务日志 612MB（LDF 已大于 MDF），说明大事务写入 + FULL 恢复模型下日志未及时截断。
   - 建议：按天分区或按天归档清理（如保留 7/30 天可配）；MCP 请求/响应正文移到独立表或对象存储，主表只留摘要/哈希；数据库切 SIMPLE 或定期 `BACKUP LOG`，并监控 LDF 占比。
4. **附件存库的容量边界（P1）**：`Attachment.Content` 直接 `VARBINARY(MAX)` 存库，图片截图每张几十 KB 到数 MB，24h 上传 143 次。小规模下便于备份，但长期会推高 MDF/LDF 与备份时长。建议评估「DB 只存元数据 + 文件落对象存储/本地盘（Nginx 直出）」，并给单文件大小与数量设上限。
5. **搜索与索引（P2）**：
   - `IssueService` 的列表检索对标题/描述/评论使用 `Contains(term)`，在 SQL Server 上翻译为 `LIKE '%term%'`，无法利用 B 树索引，数据量增长后是全表扫描。建议热点列用全文索引，或至少限制搜索字段并加长度上限。
   - 已建 28 个索引（`ProjectId+Number` 唯一、`ColumnId+Rank`、`Comment(IssueId, Id)` 等），核心分页已在数据库侧完成（AP-240），方向正确；可再核对 `Issues(ProjectId, UpdatedAtUtc)`、`Issues(ProjectId, Status/ColumnId)` 是否覆盖全局列表按更新时间/状态过滤排序。
6. **缓存（P2）**：已统一到 `SharedKit` 的 `RedisAppCache`，按 `projects / sysvars / logs / proj:<KEY>` 作用域缓存，`GET /api/projects` 大量 304（条件请求命中）。建议补缓存命中率与失效日志指标；对高频读的 `/api/projects/{key}`（24h 3,487 次）确认写操作（工单移动、评论、设置变更）是否都精确失效了对应 scope，避免脏读。
7. **响应与带宽**：响应压缩（含 HTTPS）和 `ConditionalGetFilter` 已启用；列表接口应始终返回轻量投影（不返回评论全文/附件内容），可对 `/api/issues` 增加字段选择参数。

## 3. 方向三：任务状态流转、异常处理与操作体验

### 3.1 现状

- 七状态工作流：草稿 → 待办 → 进行中 → 待回复 → 待发布 → 待验收 → 已关闭。
- 自动回退：`StaleIssueAutomationService` 每分钟检查，`In Progress` 且超过阈值（默认 3 小时）无更新的工单刷回 `Todo`，阈值与开关存库，带 `SemaphoreSlim RunLock` 防重入，日志保留上限 500 条。
- 多轮返工记录：AP-294（详情页状态下拉受看板显隐影响缺状态）、AP-284（看板显隐看似已保存实则复用 `status-config.enabled`，未独立落库）都是**同一份状态配置被多个界面以不同语义复用**导致。

### 3.2 问题与建议

1. **状态配置单一来源（P1）**：目前状态显示名、启用关系在四处各存一份——`frontend/src/lib/status-config.ts`、`frontend/src/lib/enums.ts (STATUS_NAME_LABEL/CATEGORY_LABEL)`、后端 `McpService.cs` 中文状态名映射、`StaleIssueAutomationService.cs` 的 `StatusDisplayName` 与日志本地化。任何新增/改名状态都要同步多处，容易漏（正是 AP-294 类问题温床）。建议后端提供统一状态字典接口（category / 默认中文名 / 列名），前端与 MCP、自动回退都从该字典读取；最终展示只保留 `resolveDisplayStatusLabel` 单一入口，并加契约测试。
2. **长任务活跃判定（P1）**：自动回退只看 issue 的 `UpdatedAtUtc`，Agent 跑长构建/部署/调研时若只发心跳不写 issue，会被误判超时刷回待办，导致被其他 Agent 重复领取。建议把 Agent 心跳 / `report_agent_activity` 也视为活跃信号（回退条件加「最近 N 分钟无 Agent 活动」），或提供显式「处理中锁定」；并保留被回退时写入日志与评论提示，便于追责。
3. **异常处理一致性（P1）**：后端有 `UseDomainExceptions` 统一异常与 `RequestLoggingMiddleware` 相关链路 ID，但：
   - 前端 `queryClient` 关闭重试且无全局错误边界，自动保存失败时仅局部提示，容易静默丢改动；
   - 建议写操作统一返回 `correlationId`，前端在报错 Toast 中展示并可一键复制反馈；
   - 长耗时写操作（部署、发送）应有超时与取消（`CancellationToken` 全链路传递，检查控制器与服务是否都透传）。
4. **操作体验（P2）**：
   - 详情页自动保存逻辑（AP-174：服务端快照刷新时保留未落库草稿）较复杂，但界面缺少「保存中 / 已保存 / 保存失败」明确状态，建议在标题旁加轻量状态条；
   - 看板拖拽与批量移动缺少撤销（Undo）与失败回滚动画；
   - 全局列表筛选条件未完全同步到 URL（部分会丢），建议所有筛选/排序/分页写入 query string，便于分享与刷新保持；
   - 创建/编辑弹窗在窄屏下可全屏化。

## 4. 方向四：日志、监控、告警与故障排查

### 4.1 已有能力（做得好的部分）

- `RequestLoggingMiddleware`：透传/生成 `X-Correlation-Id` 写入响应头；结构化记录状态码与耗时；对 query 中 token/密码等敏感参数打码；统计响应字节数；对 MCP 额外缓存请求/响应体（≤64K）供详情查看。
- `ApiLogWriter`：`Channel` 有界队列（2,000）+ 批量（100/批、250ms 刷盘）+ 后台服务异步写库，避免写日志拖慢被测接口。
- 系统监控 `SystemMetricsService`：2 秒采样 CPU/内存/网络/磁盘/MSSQL 文件大小；API 性能页提供 P50/P95/P99、失败数、慢请求 Top10 与按接口排序分页；`/api/logs` 支持按时间范围、结果、方法、MCP 工具、调用者身份过滤搜索。
- 业务日志：Release 日志、Agent 处理日志（处理时长/说明）、Agent 活动日志（`AgentActivityLog`）、自动化运行日志（带分页与手动清理）。

### 4.2 缺口与建议

1. **没有主动告警（P0）**：慢调用 18 次/24h（最高 387s）、某接口失败率突增、服务重启（uptime 从 0 开始）、DB LDF 增长、磁盘/内存阈值，目前都只能人工打开设置页看。建议实现轻量告警规则表（指标 + 阈值 + 时间窗 + 通知方式），命中后通过站内通知 / Agent Mail / Webhook 发出，并记录告警历史。最低成本做法：后台每分钟取 `/api/performance` 同源统计，超阈值就写一条系统通知。
2. **日志丢弃无感知（P1）**：`Channel` 满时 `DropOldest` 静默覆盖，无计数指标；建议增加 `DroppedCount` 并在监控页展示，同时把队列水位纳入告警。
3. **排查路径割裂（P1）**：性能页看到慢接口，点进日志列表看不到请求体/响应体（只有 MCP 有），无法定位慢在哪一段（DB / 外部 HTTP / 序列化）。建议：
   - 对慢请求按需采样记录 SQL 耗时或下游 HTTP 耗时（OpenTelemetry ActivitySource 或自建 span）；
   - 日志详情页展示 correlationId，并支持「按 correlationId 聚合一次请求链路上的多条记录」。
4. **前端错误无回传（P2）**：前端未捕获异常、接口失败、白屏没有上报通道，线上问题只能等用户描述。建议加轻量 `/api/client-errors` 或复用日志表，带 correlationId、路由与 UA，批量上报。
5. **日志检索性能（P2）**：`/api/logs` 24h 已 8.6 万行且持续增长，列表与统计（`stats`）平均 132ms；建议至少保留期 + 常用过滤列联合索引（`RequestedAtUnixMs + StatusCode`、`Path`），并限制最大时间范围。

## 5. 方向五：权限安全、代码结构与部署自动化

### 5.1 权限与安全

- 认证：JWT Bearer，`ValidateIssuer/Audience/IssuerSigningKey/ValidateLifetime` 全开，`ClockSkew` 30 秒，密钥强制 ≥32 字节；令牌有效期 8 小时（`TokenService.ExpiresHours = 8`）。建议：确认是否有刷新/续期机制，长任务中途过期体验差；退出登录时服务端令牌黑名单或缩短有效期 + 滑动续期。
- 限流：仅 `/api/auth/login` 挂了 `[EnableRateLimiting(RateLimitPolicies.Login)]`（按 TCP 对端 IP，防止 PBKDF2 被当 CPU DoS）；`/api/mcp`、附件上传、导出等重接口无限流。当前 24h 8.6 万请求主要来自 Agent 高频轮询（`/api/workbuddy/local-tasks/claim` 等 204 轮询）。建议对 MCP 按用户/令牌加每分钟配额与并发上限，超限返回 429 并记录。
- 登录失败：24h 内 `/api/auth/login` 11 次全部失败（无成功），疑似外部扫描或旧脚本，建议加失败次数锁定/验证码与来源 IP 记录，并确认生产是否存在默认账号。
- 权限模型：`ProjectAccessService` 按 Viewer/Member/Admin 校验，MCP 工具以令牌所属用户身份执行并遵循项目角色；建议补一组 MCP 越权回归测试（Viewer 调用 `move_issue`/`add_comment` 应拒绝）。
- 输入与 XSS：前端 `lib/rich-text.ts` 采用标签白名单（P/BR/STRONG/…/IMG/HR）渲染富文本，附件链接自动加 token、存储前去 token（`stripAttachmentTokens`）设计合理；但富文本、评论 HTML 是在**渲染时**才过滤，入库未做服务端校验/规范化，若未来有别的客户端（移动端、邮件导出）直接渲染存储内容会有 XSS 风险。建议写入侧做一次服务端白名单清洗与长度上限。
- 上传：附件直接 `VARBINARY(MAX)` 入库，未发现 `MaxRequestBodySize`/`FormOptions`/文件类型白名单的显式配置（使用框架默认值），建议显式设置单文件与单请求上限、校验图片 magic number、下载响应加 `Content-Disposition: attachment` 与 `X-Content-Type-Options: nosniff`。
- 凭据与密钥：JWT Key 走配置已校验；需确认 `deploy/agent-pilot.env`、SSO client secret、GitHub/Open Platform Token 均只在服务器环境变量或用户机密中，不入仓库、不写日志、不进 issue 评论（本次调研未在评论中引用任何密钥）。

### 5.2 代码结构

- 规模：后端约 1.2 万行 / 101 文件，前端约 1.4 万行 / 92 文件，测试约 1.4 万行；`TODO/FIXME` 仅 2 处且为注释，`console.log` 0 处，raw SQL 0 处，代码卫生较好。
- 超大文件需拆分：`WorkBuddyOpenPlatformService.cs` 1,271 行、`McpService.cs` 981 行、`IssueService.cs` 671 行、`AgentManagementService.cs` 593 行、`IssuePage.tsx` 1,241 行。`McpService` 与 REST Service 存在业务规则重复（状态映射、权限、字段校验），建议抽公共领域服务，MCP 层只做参数适配与结果映射。
- 状态字典/错误码/前端路由常量已有集中趋势（`lib/enums.ts`、`lib/status-config.ts`、`lib/project-routes.ts`），继续把第 3 节提到的重复字典收敛。
- 测试：vitest 87 文件 364 用例、dotnet 240 用例全过，质量基线不错；建议补充：契约测试（MCP 工具参数/返回结构）、性能基线测试（列表 1 万工单分页）、Playwright 级端到端（现 e2e 为脚本直连线上，建议对关键路径保留）。

### 5.3 部署自动化

- 现有 `deploy/deploy.sh`：本地构建（npm build + dotnet publish）→ 打包 → `scp` 上传 → 远程 `stage-release.sh` 按「文件级清单 + 硬链接复用未变文件」增量发布（AP-249），健康检查 `curl /api/health`；本次实测发布耗时约 2.3 秒、变更 37-38 个文件，效率很好。
- 改进建议：
  1. **失败自动回滚**：健康检查失败或启动异常时自动切回上一 release（保留 `current/previous` 软链），并输出回滚结果；部署完成后自动登记 Release 日志（目前由 Agent 额外调 `POST /api/release-logs` 补登）。
  2. **CI 化**：目前由本地/Agent 脚本直连生产服务器（依赖本机 SSH 凭据）。建议 GitHub Actions：PR 触发 tsc + vitest + dotnet test，main 合并后构建制品并部署，人工审批卡点保留；部署日志与 commit、Release 日志自动关联。
  3. **可观测性**：发布前后记录 `/api/health`、错误率与 P95 对比，异常自动中止；服务重启后 uptime 清零可作为重启告警依据。
  4. **配置管理**：环境变量/密钥统一由服务器 `/etc/agent-pilot/agent-pilot.env`（600 权限）提供，禁止写入仓库或脚本默认值；部署脚本使用专用低权限部署账号与 `known_hosts` 校验。

## 6. 建议路线图

**第一阶段（1-2 天，止血 + 可见）**
1. `/api/workbuddy/send` 改异步任务 + 超时；
2. 告警规则最小闭环（慢调用/失败率/重启/日志丢弃/数据库增长）；
3. API 日志保留期与清理任务，MCP 大字段拆分；
4. `/api/performance` 改 SQL 聚合或预聚合。

**第二阶段（3-5 天，体验与一致性）**
5. 全局列表筛选区响应式改造与设计令牌统一；
6. 状态字典单一来源 + MCP/REST 公共领域服务抽取 + 越权测试；
7. 长任务活跃判定纳入 Agent 心跳，避免自动回退误刷；
8. 附件上传限制 + MCP 限流配额 + 服务端富文本清洗。

**第三阶段（持续）**
9. 前端大组件拆分、全局错误边界/Toast/骨架屏、前端错误上报；
10. 部署 CI 化 + 自动回滚 + Release 日志自动登记；
11. 业务指标面板（工单各状态停留时长、积压、Agent 处理成功率与耗时趋势）。

## 7. 数据来源与复现

- 线上性能：`GET https://117.62.207.234:8482/api/performance?range=24h&page=1&pageSize=50&sortBy=p95&sortDir=desc`（返回 summary、接口维度统计、慢请求 Top10；24h 调用量 85,799，失败 297，慢调用 18）。
- 线上日志：`GET /api/logs?range=24h&page=1&pageSize=5`（total 85,800，stats 汇总）。
- 系统指标：`GET /api/system/metrics`（CPU 2.1%、内存 45.7%、DB 数据 478MB、事务日志 612MB、进程常驻 338MB）。
- 界面截图：附件 1233（全局列表筛选区裁切）、附件 1234（详情状态下拉显示与列表不一致，已由 AP-294 修复）。
- 代码位置：`backend/api/Services/ApiPerformanceService.cs`（`MaxSample = 200_000`）、`Services/ApiLogWriter.cs`（Channel 批量写、`DropOldest`）、`Middleware/RequestLoggingMiddleware.cs`（链路 ID、脱敏、MCP 正文缓存）、`Models/ApiLog.cs`（64K 正文）、`Models/Attachment.cs`（`VARBINARY(MAX)`）、`Models/TokenService.cs`（8 小时）、`Services/IssueService.cs`（`Contains` 搜索）、`Services/StaleIssueAutomationService.cs`（状态字典、自动回退）、`frontend/src/styles.css`（5,317 行 / 10 个 `@media` / 198 处硬编码色值）、`frontend/src/pages/IssuePage.tsx`（1,241 行）、`frontend/src/lib/status-config.ts` 与 `lib/enums.ts`（重复状态字典）。
