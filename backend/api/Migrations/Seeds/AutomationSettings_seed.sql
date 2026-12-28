-- AP-164：默认启用「超时未更新 In Progress 自动回退」定时任务，阈值 3 小时（幂等，仅首次插入）。
IF NOT EXISTS (SELECT 1 FROM [automation].[AutomationSettings] WHERE [Id] = 1)
INSERT INTO [automation].[AutomationSettings] ([Id], [StaleIssueEnabled], [StaleIssueThresholdHours], [UpdatedAtUtc])
VALUES (1, 1, 3, SYSUTCDATETIME());
