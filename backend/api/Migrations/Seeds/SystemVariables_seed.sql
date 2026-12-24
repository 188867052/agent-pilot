-- AP-176：系统变量默认值（幂等，仅首次插入）：状态统计自动刷新间隔 3 秒、最近访问最多显示 5 条。
INSERT OR IGNORE INTO [SystemVariables] ([Key], [Value], [UpdatedAtUtc]) VALUES ('stats.refreshSeconds', '3', datetime('now'));
INSERT OR IGNORE INTO [SystemVariables] ([Key], [Value], [UpdatedAtUtc]) VALUES ('recent.maxItems', '5', datetime('now'));
