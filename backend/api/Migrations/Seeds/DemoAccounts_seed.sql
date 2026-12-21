-- 演示账号（口令统一为 Passw0rd!，仅用于本地演示）。
-- 按邮箱 upsert：已存在则跳过，避免覆盖运行时改过的密码。
INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT 'admin@jira.local', '陈晓', 'v1.fUkPpnw6jTI+js5W1D++FQ==.ZHWfkOqD73CUOdnQdxf93q6uvIYDm+8/MjuJy5Xcb+Y=', '#2563eb', datetime('now', '-40 days')
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'admin@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT 'maya@jira.local', 'Maya Patel', 'v1.JyjwPYvKQJY7RMDqc5yqlw==.KQdo4lHWF7XPueJKsWiHSkQiWZ/DiZCGS2FaebG7cFw=', '#db2777', datetime('now', '-38 days')
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'maya@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT 'leo@jira.local', '张磊', 'v1.XXqmML7n/DxLjjp3L3hZMQ==.TS8igiHZW1vQoIkluAAiqD5+qAXBPdNDOTCjLC5dfUQ=', '#0891b2', datetime('now', '-35 days')
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'leo@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT 'sofia@jira.local', 'Sofia Rossi', 'v1.SnnDUspxCjZI8ncMJwnysA==.iNadk8wawKZ98ITcICfU3luXDed21tjmRZGc3pwXSPc=', '#7c3aed', datetime('now', '-30 days')
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'sofia@jira.local');

INSERT INTO [Users] ([Email], [DisplayName], [PasswordHash], [AvatarColor], [CreatedAtUtc])
SELECT 'kai@jira.local', 'Kai Nguyen', 'v1.pqGqk1faL7LC4Yy0kR8gtg==.JW7Gfiv/orC2h7bS+fetcjRuG2laRCipRVyo4olctpo=', '#ea580c', datetime('now', '-28 days')
WHERE NOT EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'kai@jira.local');
