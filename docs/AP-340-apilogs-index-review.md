# AP-340 ApiLogs 旧索引评估

当前索引：`IX_ApiLogs_RequestedAtUnixMs`、`IX_ApiLogs_DurationMs`、`IX_ApiLogs_Perf_RequestedAt_Cover`、`IX_ApiLogs_Perf_DurationDesc_IdDesc` 及主键。性能概览使用两个 Perf 覆盖索引；旧索引与部分键前缀重叠，但可能仍服务其他日志筛选/排序路径。

结论：本轮不下线旧索引。先保留现有查询计划与回退能力，在性能看板积累至少一个完整业务周期（建议 7 天）的 sys.dm_db_index_usage_stats 读数，确认 seeks/scans/lookups/user_updates 后，再单独提交 DROP INDEX 迁移并观察。当前写入放大收益不足以抵消误删索引导致的回归风险。
