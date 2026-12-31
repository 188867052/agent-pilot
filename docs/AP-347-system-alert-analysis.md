# AP-347 系统告警分析（2026-12-30）

> 数据来源：线上 `GET /api/alerts`（system.SystemAlerts）、`sys.database_files`、`sys.databases`、`system.ApiLogs`，2026-12-30 17:20（Asia/Shanghai）通过只读 SQL 采集。

## 1. 告警现状（12-29 ~ 12-30 共 76 条，未确认 73 条）

| 类型 | 未确认 | 已确认 | 首次（UTC） | 最近（UTC） | 说明 |
| --- | --- | --- | --- | --- | --- |
| database_growth 数据库增长 | 54 | 1 | 12-29 05:39 | 12-30 08:50 | 每 30 分钟一条，数值完全相同（2.01 GB / 968.0 MB / 212.4%） |
| service_restart 服务重启 | 15 | 1 | 12-29 05:39 | 12-30 08:46 | 与 12-29/12-30 的每次发布重启一一对应（12-30 共 8 次） |
| slow_calls 慢调用 | 7 | 1 | 12-29 05:42 | 12-30 06:58 | 多数为发布/重启后预热或回滚窗口的 2~3 s 抖动，最长 30016 ms |
| high_failure_rate 失败率 | 2 | 0 | 12-29 06:41 | 12-30 00:18 | 10.8%（269 次 / 失败 29）与 14.5%（332 次 / 失败 48） |

结论：**规则本身能发现问题，但告警生命周期缺失**——同类告警每过冷却期（30 分钟）就新建一条，条件消失后也不会自动收敛，导致「同一件事刷 50+ 条」，人工只能「全部确认」把真正的新告警一起淹没。

## 2. 逐项根因

### 2.1 数据库事务日志过大（database_growth，54 条未确认）——真实隐患，需运维处理

实测：数据库名已为 `agent-pilot`，但物理/逻辑文件名仍为历史 `jira.mdf`（968.0 MB）与 `jira_log.ldf`（2120.0 MB，占比 212.4%，阈值 80%）；`recovery_model_desc = FULL`、`log_reuse_wait_desc = LOG_BACKUP`。

- FULL 恢复模式下只有**事务日志备份**才能截断日志；当前实例没有任何日志备份任务，所以日志只增不减，占比长期 >80%，每 30 分钟必然再次命中规则。
- 管理员评论要求「把数据库文件改成和项目一致」：停应用 → `ALTER DATABASE [agent-pilot] SET OFFLINE` → 磁盘重命名 `jira.mdf/jira_log.ldf` 为 `agent-pilot.mdf/agent-pilot_log.ldf` → `ALTER DATABASE [agent-pilot] MODIFY FILE` 更新路径与逻辑名 → `SET ONLINE` → 起应用并 `/api/health` 校验。
- 日志根因仍需二选一（需 DBA 确认）：改 SIMPLE 后 `DBCC SHRINKFILE`，或建立定时日志备份；改名本身不截断已增长的日志。
- 应用侧已做的降噪：同类型未确认告警只保留一条并累计次数；占比回落到阈值以下时自动置为「已恢复」；提示文案补充恢复模式与截断建议。

### 2.2 服务重启（service_restart，15 条未确认）——发布重启被当异常告警

12-30 08:46、07:56、06:49、06:04、05:06… 每个时间点都能在 `release.ReleaseLogs` 找到对应发布（含 hotfix 回滚）。发布重启是预期行为，由 Release 日志追溯即可；原规则一律发「请确认发布或异常退出原因」，导致每次发布都留下待确认告警。

- 代码处理：告警评估时查询 15 分钟内已完成/进行中的 Release 记录；命中则视为发布触发的正常重启，不产生告警（只写应用日志）。**未命中发布记录的重启仍然告警**，文案改为「未匹配到 15 分钟内的发布记录，请确认是否异常退出」。

### 2.3 慢调用（slow_calls，7 条未确认）——多为发布/回滚窗口的瞬时尖峰

- 12-30 06:58 UTC 的「最长 30016 ms」与当天 RS3 存储过程会话计划退化导致的 `/api/performance` 30 秒超时（AP-330 回滚 hotfix，release `20261230T065819Z`）时间吻合，根因已由回滚修复。
- 04~05 UTC 的 2391 ms / 2859 ms 尖峰出现在发布重启后的预热窗口。
- 代码处理：慢调用回落到阈值以下后自动「已恢复」；持续存在时只保留一条并累计次数与最新最大值。

### 2.4 接口失败率（high_failure_rate，2 条未确认）

- 12-29 06:41：5 分钟内 332 次调用、失败 48 次（14.5%）；12-30 00:18：269 次、失败 29 次（10.8%）。
- 线上 `system.ApiLogs` 只保留了 12-30 08:00 UTC 之后的记录（24 小时保留期内被清理），两次失败的具体路由已无法回溯；从时间点看与多 Agent 集中轮询（MCP 调用突发）相符，建议后续在 ApiLogs 保留期内排查 4xx/5xx 路由分布。
- 代码处理：失败率回落后自动「已恢复」，避免历史一次性尖峰长期挂在待确认列表。

## 3. 本次代码改动（PR 见工单，`autoExecute=true` 完整流程）

| 改动 | 文件 |
| --- | --- |
| 告警实体/表新增 `OccurrenceCount`、`LastOccurredAtUtc`、`ResolvedAtUtc` 与 `resolved` 状态；按 AP-355 门禁仅改 Tables 声明，启动时由 `SchemaSynchronizer` 对齐存量库模块 schema 缺失列 | `Models/SystemAlert.cs`、`Migrations/Tables/SystemAlerts.sql`、`Data/SchemaSynchronizer.cs`、`Data/DatabaseMigrations.cs`、`AppDbContext.cs` |
| 未确认告警原地更新（次数+1、最新详情、最近发生时间），状态型规则合并历史重复未确认告警 | `Services/SystemAlertService.cs` |
| 状态型规则（慢调用/失败率/数据库增长）条件消失自动置 `resolved`；事件型（重启/日志丢弃）保留人工确认 | `Services/SystemAlertService.cs` |
| 发布窗口（15 分钟）内重启不再告警；数据库增长文案补充恢复模式处理建议 | `Services/SystemAlertService.cs` |
| 列表契约与前端：已恢复状态徽章、发生次数、最近发生时间、统计卡片 | `Contracts/SystemAlertContracts.cs`、`components/system-alert-settings.tsx`、`styles.css` |

上线后预期：database_growth 54 条未确认合并为 1 条（其余标为已恢复，历史仍可查）；每次发布不再新增重启告警；慢调用/失败率回落后自动收敛。
