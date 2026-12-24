-- AP-164：默认启用「超时未更新 In Progress 自动回退」定时任务，阈值 3 小时（幂等，仅首次插入）。
INSERT OR IGNORE INTO [AutomationSettings] ([Id], [StaleIssueEnabled], [StaleIssueThresholdHours], [UpdatedAtUtc])
VALUES (1, 1, 3, datetime('now'));
