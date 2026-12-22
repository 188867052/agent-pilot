-- 额外项目：Quant / SSO / Jira / Workspace。
-- 幂等：按项目 Key 判断，已存在则跳过；启动时重复执行不会重复插入。

-- ---------------------------------------------------------------------------
-- 项目
-- ---------------------------------------------------------------------------
INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'QUANT', 'Quant', '量化数据工作台：策略研究、因子分析与数据管道。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'admin@jira.local'),
       datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'QUANT');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'SSO', 'SSO', '统一身份认证：登录、权限与单点登录管理。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'admin@jira.local'),
       datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'SSO');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'JIRA', 'Jira', '问题与项目管理：Jira Lite 自身的迭代与缺陷跟踪。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'admin@jira.local'),
       datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'JIRA');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'WORKSPACE', 'Workspace', '定时任务管理：任务编排、调度与自动化运维。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'admin@jira.local'),
       datetime('now')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'WORKSPACE');

-- 已存在但描述为空的项目补充默认描述；已有描述（例如 Jira 的 repo 地址）保持不变。
UPDATE [Projects]
SET [Description] = CASE [Key]
    WHEN 'QUANT' THEN '量化数据工作台：策略研究、因子分析与数据管道。'
    WHEN 'SSO' THEN '统一身份认证：登录、权限与单点登录管理。'
    WHEN 'JIRA' THEN '问题与项目管理：Jira Lite 自身的迭代与缺陷跟踪。'
    WHEN 'WORKSPACE' THEN '定时任务管理：任务编排、调度与自动化运维。'
END
WHERE [Key] IN ('QUANT', 'SSO', 'JIRA', 'WORKSPACE')
  AND ([Description] IS NULL OR TRIM([Description]) = '');

-- ---------------------------------------------------------------------------
-- 成员：覆盖本地演示账号与 SSO 账号，确保当前登录用户能看到这四个项目。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._extra_members;
CREATE TEMP TABLE _extra_members (Email TEXT, Role TEXT);

INSERT INTO _extra_members VALUES
    ('admin@jira.local', 'Admin'),
    ('maya@jira.local', 'Admin'),
    ('542153354@qq.com', 'Admin'),
    ('demo@sso.com', 'Member');

INSERT INTO [ProjectMembers] ([ProjectId], [UserId], [Role], [JoinedAtUtc])
SELECT project.[Id], account.[Id], seed.[Role], datetime('now')
FROM [Projects] project
JOIN _extra_members seed ON 1 = 1
JOIN [Users] account ON account.[Email] = seed.[Email]
WHERE project.[Key] IN ('QUANT', 'SSO', 'JIRA', 'WORKSPACE')
  AND NOT EXISTS (
      SELECT 1 FROM [ProjectMembers] member
      WHERE member.[ProjectId] = project.[Id] AND member.[UserId] = account.[Id]);

DROP TABLE temp._extra_members;

-- ---------------------------------------------------------------------------
-- 默认工作流列：Draft / To Do / In Progress / Verify / Close
-- 幂等按列名跳过：已存在的项目列不会被覆盖；线上老项目由 DATAFIX 补列/改名。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._extra_columns;
CREATE TEMP TABLE _extra_columns (ProjectKey TEXT, Name TEXT, Category TEXT, SortOrder INTEGER, WipLimit INTEGER);

INSERT INTO _extra_columns VALUES
    ('QUANT', 'Draft', 'Draft', 0, NULL),
    ('QUANT', 'To Do', 'Todo', 1, NULL),
    ('QUANT', 'In Progress', 'InProgress', 2, 5),
    ('QUANT', 'Verify', 'Done', 3, NULL),
    ('QUANT', 'Close', 'Closed', 4, NULL),
    ('SSO', 'Draft', 'Draft', 0, NULL),
    ('SSO', 'To Do', 'Todo', 1, NULL),
    ('SSO', 'In Progress', 'InProgress', 2, 5),
    ('SSO', 'Verify', 'Done', 3, NULL),
    ('SSO', 'Close', 'Closed', 4, NULL),
    ('JIRA', 'Draft', 'Draft', 0, NULL),
    ('JIRA', 'To Do', 'Todo', 1, NULL),
    ('JIRA', 'In Progress', 'InProgress', 2, 5),
    ('JIRA', 'Verify', 'Done', 3, NULL),
    ('JIRA', 'Close', 'Closed', 4, NULL),
    ('WORKSPACE', 'Draft', 'Draft', 0, NULL),
    ('WORKSPACE', 'To Do', 'Todo', 1, NULL),
    ('WORKSPACE', 'In Progress', 'InProgress', 2, 5),
    ('WORKSPACE', 'Verify', 'Done', 3, NULL),
    ('WORKSPACE', 'Close', 'Closed', 4, NULL);

INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT project.[Id], seed.[Name], seed.[Category], seed.[SortOrder], seed.[WipLimit]
FROM _extra_columns seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] column
    WHERE column.[ProjectId] = project.[Id] AND column.[Name] = seed.[Name]);

DROP TABLE temp._extra_columns;
