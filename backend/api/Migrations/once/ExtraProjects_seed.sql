-- 额外项目：Quant / SSO / Jira / Workspace。
-- 幂等：按项目 Key 判断，已存在则跳过；启动时重复执行不会重复插入。

-- ---------------------------------------------------------------------------
-- 项目
-- ---------------------------------------------------------------------------
INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'QUANT', N'Quant', N'量化数据工作台：策略研究、因子分析与数据管道。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local'),
       SYSUTCDATETIME()
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'QUANT');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'SSO', N'SSO', N'统一身份认证：登录、权限与单点登录管理。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local'),
       SYSUTCDATETIME()
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'SSO');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'JIRA', N'Agent Pilot', N'问题与项目管理：Agent Pilot 自身的迭代与缺陷跟踪。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local'),
       SYSUTCDATETIME()
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'JIRA');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'WORKSPACE', N'Workspace', N'定时任务管理：任务编排、调度与自动化运维。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local'),
       SYSUTCDATETIME()
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'WORKSPACE');

-- 已存在但描述为空的项目补充默认描述；已有描述（例如 Jira 的 repo 地址）保持不变。
UPDATE [Projects]
SET [Description] = CASE [Key]
    WHEN N'QUANT' THEN N'量化数据工作台：策略研究、因子分析与数据管道。'
    WHEN N'SSO' THEN N'统一身份认证：登录、权限与单点登录管理。'
    WHEN N'JIRA' THEN N'问题与项目管理：Agent Pilot 自身的迭代与缺陷跟踪。'
    WHEN N'WORKSPACE' THEN N'定时任务管理：任务编排、调度与自动化运维。'
END
WHERE [Key] IN (N'QUANT', N'SSO', N'JIRA', N'WORKSPACE')
  AND ([Description] IS NULL OR TRIM([Description]) = N'');

-- ---------------------------------------------------------------------------
-- 成员：覆盖本地演示账号与 SSO 账号，确保当前登录用户能看到这四个项目。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_extra_members;
CREATE TABLE #_extra_members (Email NVARCHAR(MAX), Role NVARCHAR(MAX));

INSERT INTO #_extra_members VALUES
    (N'admin@jira.local', N'Admin'),
    (N'maya@jira.local', N'Admin'),
    (N'admin@sso.com', N'Admin'),
    (N'agent@sso.com', N'Admin');

INSERT INTO [ProjectMembers] ([ProjectId], [UserId], [Role], [JoinedAtUtc])
SELECT project.[Id], account.[Id], seed.[Role], SYSUTCDATETIME()
FROM [Projects] project
JOIN #_extra_members seed ON 1 = 1
JOIN [Users] account ON account.[Email] = seed.[Email]
WHERE project.[Key] IN (N'QUANT', N'SSO', N'JIRA', N'WORKSPACE')
  AND NOT EXISTS (
      SELECT 1 FROM [ProjectMembers] member
      WHERE member.[ProjectId] = project.[Id] AND member.[UserId] = account.[Id]);

DROP TABLE #_extra_members;

-- ---------------------------------------------------------------------------
-- 默认工作流列：Draft / To Do / In Progress / Done / Close
-- 幂等按列名跳过：已存在的项目列不会被覆盖；线上老项目由 DATAFIX 补列/改名。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_extra_columns;
CREATE TABLE #_extra_columns (ProjectKey NVARCHAR(MAX), Name NVARCHAR(MAX), Category NVARCHAR(MAX), SortOrder INT, WipLimit INT);

INSERT INTO #_extra_columns VALUES
    (N'QUANT', N'Draft', N'Draft', 0, NULL),
    (N'QUANT', N'To Do', N'Todo', 1, NULL),
    (N'QUANT', N'In Progress', N'InProgress', 2, 5),
    (N'QUANT', N'Done', N'Done', 3, NULL),
    (N'QUANT', N'Close', N'Closed', 4, NULL),
    (N'SSO', N'Draft', N'Draft', 0, NULL),
    (N'SSO', N'To Do', N'Todo', 1, NULL),
    (N'SSO', N'In Progress', N'InProgress', 2, 5),
    (N'SSO', N'Done', N'Done', 3, NULL),
    (N'SSO', N'Close', N'Closed', 4, NULL),
    (N'JIRA', N'Draft', N'Draft', 0, NULL),
    (N'JIRA', N'To Do', N'Todo', 1, NULL),
    (N'JIRA', N'In Progress', N'InProgress', 2, 5),
    (N'JIRA', N'Done', N'Done', 3, NULL),
    (N'JIRA', N'Close', N'Closed', 4, NULL),
    (N'WORKSPACE', N'Draft', N'Draft', 0, NULL),
    (N'WORKSPACE', N'To Do', N'Todo', 1, NULL),
    (N'WORKSPACE', N'In Progress', N'InProgress', 2, 5),
    (N'WORKSPACE', N'Done', N'Done', 3, NULL),
    (N'WORKSPACE', N'Close', N'Closed', 4, NULL);

INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT project.[Id], seed.[Name], seed.[Category], seed.[SortOrder], seed.[WipLimit]
FROM #_extra_columns seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] col
    WHERE col.[ProjectId] = project.[Id] AND col.[Name] = seed.[Name]);

DROP TABLE #_extra_columns;
