-- AP-176：系统变量默认值（幂等，仅首次插入）：状态统计自动刷新间隔 3 秒、最近访问最多显示 5 条。
IF NOT EXISTS (SELECT 1 FROM [system].[SystemVariables] WHERE [Key] = N'stats.refreshSeconds')
INSERT INTO [system].[SystemVariables] ([Key], [Value], [UpdatedAtUtc]) VALUES (N'stats.refreshSeconds', N'3', SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM [system].[SystemVariables] WHERE [Key] = N'recent.maxItems')
INSERT INTO [system].[SystemVariables] ([Key], [Value], [UpdatedAtUtc]) VALUES (N'recent.maxItems', N'5', SYSUTCDATETIME());
