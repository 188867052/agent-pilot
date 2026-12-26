-- 演示账号（口令统一为 Passw0rd!，仅用于本地演示）。
-- 按邮箱 upsert：已存在则跳过，避免覆盖运行时改过的密码。
INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT N'admin@jira.local', N'陈晓', N'v1.fUkPpnw6jTI+js5W1D++FQ==.ZHWfkOqD73CUOdnQdxf93q6uvIYDm+8/MjuJy5Xcb+Y=', N'#2563eb', DATEADD(day, -40, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT N'maya@jira.local', N'Maya Patel', N'v1.JyjwPYvKQJY7RMDqc5yqlw==.KQdo4lHWF7XPueJKsWiHSkQiWZ/DiZCGS2FaebG7cFw=', N'#db2777', DATEADD(day, -38, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'maya@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT N'leo@jira.local', N'张磊', N'v1.XXqmML7n/DxLjjp3L3hZMQ==.TS8igiHZW1vQoIkluAAiqD5+qAXBPdNDOTCjLC5dfUQ=', N'#0891b2', DATEADD(day, -35, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'leo@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT N'sofia@jira.local', N'Sofia Rossi', N'v1.SnnDUspxCjZI8ncMJwnysA==.iNadk8wawKZ98ITcICfU3luXDed21tjmRZGc3pwXSPc=', N'#7c3aed', DATEADD(day, -30, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'sofia@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT N'kai@jira.local', N'Kai Nguyen', N'v1.pqGqk1faL7LC4Yy0kR8gtg==.JW7Gfiv/orC2h7bS+fetcjRuG2laRCipRVyo4olctpo=', N'#ea580c', DATEADD(day, -28, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'kai@jira.local');
