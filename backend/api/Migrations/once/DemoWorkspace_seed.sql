-- 演示工作区：两个项目、成员、工作流列、迭代、问题、评论、附件。
-- 全部采用“存在即跳过”的写法：种子只在库为空时生效，之后用户在界面上的修改不会被启动流程覆盖。

-- ---------------------------------------------------------------------------
-- 项目
-- ---------------------------------------------------------------------------
INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'DEMO',
       N'Jira Lite 演示项目',
       N'可以直接点开体验的看板项目：登录、拖拽改状态、迭代规划、报表统计都在这里。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local'),
       DATEADD(day, -30, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'DEMO');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT N'OPS',
       N'平台运维',
       N'基础设施与运维工单：备份、监控、发布流程。',
       (SELECT [Id] FROM [Users] WHERE [Email] = N'maya@jira.local'),
       DATEADD(day, -26, SYSUTCDATETIME())
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = N'OPS');

-- ---------------------------------------------------------------------------
-- 成员
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_members;
CREATE TABLE #_seed_members (ProjectKey NVARCHAR(MAX), Email NVARCHAR(MAX), Role NVARCHAR(MAX), DaysAgo INT);

INSERT INTO #_seed_members VALUES
    (N'DEMO', N'admin@jira.local', N'Admin', 30),
    (N'DEMO', N'maya@jira.local', N'Admin', 28),
    (N'DEMO', N'leo@jira.local', N'Member', 27),
    (N'DEMO', N'sofia@jira.local', N'Member', 25),
    (N'DEMO', N'kai@jira.local', N'Member', 20),
    (N'OPS', N'maya@jira.local', N'Admin', 26),
    (N'OPS', N'admin@jira.local', N'Member', 24),
    (N'OPS', N'kai@jira.local', N'Member', 18);

INSERT INTO [ProjectMembers] ([ProjectId], [UserId], [Role], [JoinedAtUtc])
SELECT project.[Id], account.[Id], seed.[Role], DATEADD(day, -CAST(seed.[DaysAgo] AS INT), SYSUTCDATETIME())
FROM #_seed_members seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Users] account ON account.[Email] = seed.[Email]
WHERE NOT EXISTS (
    SELECT 1 FROM [ProjectMembers] member
    WHERE member.[ProjectId] = project.[Id] AND member.[UserId] = account.[Id]);

DROP TABLE #_seed_members;

-- ---------------------------------------------------------------------------
-- 工作流列（= 状态）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_columns;
CREATE TABLE #_seed_columns (ProjectKey NVARCHAR(MAX), Name NVARCHAR(MAX), Category NVARCHAR(MAX), SortOrder INT, WipLimit INT);

INSERT INTO #_seed_columns VALUES
    (N'DEMO', N'Draft', N'Draft', 0, NULL),
    (N'DEMO', N'To Do', N'Todo', 1, NULL),
    (N'DEMO', N'In Progress', N'InProgress', 2, 3),
    (N'DEMO', N'In Review', N'InProgress', 3, 3),
    (N'DEMO', N'Done', N'Done', 4, NULL),
    (N'DEMO', N'Close', N'Closed', 5, NULL),
    (N'OPS', N'Draft', N'Draft', 0, NULL),
    (N'OPS', N'To Do', N'Todo', 1, NULL),
    (N'OPS', N'In Progress', N'InProgress', 2, 2),
    (N'OPS', N'Done', N'Done', 3, NULL),
    (N'OPS', N'Close', N'Closed', 4, NULL);

INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT project.[Id], seed.[Name], seed.[Category], seed.[SortOrder], seed.[WipLimit]
FROM #_seed_columns seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] col
    WHERE col.[ProjectId] = project.[Id] AND col.[Name] = seed.[Name]);

DROP TABLE #_seed_columns;

-- ---------------------------------------------------------------------------
-- 迭代
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_sprints;
CREATE TABLE #_seed_sprints (ProjectKey NVARCHAR(MAX), Name NVARCHAR(MAX), Goal NVARCHAR(MAX), State NVARCHAR(MAX), StartOffset INT, EndOffset INT);

INSERT INTO #_seed_sprints VALUES
    (N'DEMO', N'Sprint 1 · 基础框架', N'打通登录、项目成员与问题模型。', N'Completed', -21, -7),
    (N'DEMO', N'Sprint 2 · 看板体验', N'让拖拽、筛选与迭代规划真正好用。', N'Active', -6, 4),
    (N'DEMO', N'Sprint 3 · 报表与打磨', N'补齐仪表盘与导出能力。', N'Future', 6, 20),
    (N'OPS', N'运维迭代 1', N'把备份与监控告警补齐。', N'Future', 2, 16);

INSERT INTO [Sprints] ([ProjectId], [Name], [Goal], [State], [StartDate], [EndDate], [CreatedAtUtc])
SELECT project.[Id], seed.[Name], seed.[Goal], seed.[State],
       DATEADD(day, CAST(seed.[StartOffset] AS INT), CAST(SYSUTCDATETIME() AS DATE)),
       DATEADD(day, CAST(seed.[EndOffset] AS INT), CAST(SYSUTCDATETIME() AS DATE)),
       DATEADD(day, -22, SYSUTCDATETIME())
FROM #_seed_sprints seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [Sprints] sprint
    WHERE sprint.[ProjectId] = project.[Id] AND sprint.[Name] = seed.[Name]);

DROP TABLE #_seed_sprints;

-- ---------------------------------------------------------------------------
-- 问题
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_issues;
CREATE TABLE #_seed_issues (
    ProjectKey NVARCHAR(MAX),
    Num INT,
    Title NVARCHAR(MAX),
    Description NVARCHAR(MAX),
    Type NVARCHAR(MAX),
    Priority NVARCHAR(MAX),
    ColumnName NVARCHAR(MAX),
    SprintName NVARCHAR(MAX),
    AssigneeEmail NVARCHAR(MAX),
    ReporterEmail NVARCHAR(MAX),
    Points INT,
    AgeDays INT,
    UpdatedDays INT,
    Rank REAL,
    DueInDays INT);

INSERT INTO #_seed_issues VALUES
    (N'DEMO', 1, N'支持邮箱密码登录并签发 JWT', N'登录成功后签发 8 小时有效的 token，前端存 localStorage。', N'Task', N'High', N'Done', N'Sprint 1 · 基础框架', N'admin@jira.local', N'maya@jira.local', 3, 26, 20, 1024, NULL),
    (N'DEMO', 2, N'搭建项目 / 成员数据模型', N'项目含标识、名称、负责人；成员分 Admin、Member、Viewer 三档。', N'Story', N'Medium', N'Done', N'Sprint 1 · 基础框架', N'maya@jira.local', N'admin@jira.local', 5, 24, 19, 2048, NULL),
    (N'DEMO', 3, N'把看板列定义为状态', N'列即状态，用户可增删列来自定义工作流。', N'Story', N'High', N'Done', N'Sprint 1 · 基础框架', N'admin@jira.local', N'leo@jira.local', 2, 22, 18, 3072, NULL),
    (N'DEMO', 4, N'登录页回车提交与错误提示', N'邮箱格式错误或密码错误时给出明确提示。', N'Bug', N'Medium', N'Done', N'Sprint 1 · 基础框架', N'sofia@jira.local', N'sofia@jira.local', 1, 21, 17, 4096, NULL),
    (N'DEMO', 5, N'看板支持拖拽修改状态', N'卡片可以拖到任意列，落点决定列内顺序。', N'Story', N'Highest', N'In Progress', N'Sprint 2 · 看板体验', N'leo@jira.local', N'admin@jira.local', 5, 6, 1, 1024, 3),
    (N'DEMO', 6, N'拖拽后只写 Rank，避免整列重排', N'取相邻两条 Rank 的中点，减少并发写冲突。', N'Task', N'High', N'In Progress', N'Sprint 2 · 看板体验', N'leo@jira.local', N'leo@jira.local', 3, 6, 1, 2048, 4),
    (N'DEMO', 7, N'问题编辑弹窗支持类型与优先级', N'类型 Task、Bug、Story、Epic，优先级五档。', N'Story', N'Medium', N'In Progress', N'Sprint 2 · 看板体验', N'sofia@jira.local', N'maya@jira.local', 3, 5, 0, 3072, 2),
    (N'DEMO', 8, N'列表视图按负责人 / 类型筛选', N'筛选条件组合生效，并显示命中数量。', N'Task', N'High', N'In Review', N'Sprint 2 · 看板体验', N'maya@jira.local', N'maya@jira.local', 3, 4, 1, 1024, 5),
    (N'DEMO', 9, N'筛选条件写入 URL 便于分享', N'刷新或粘贴链接后仍保持同一批筛选结果。', N'Task', N'Medium', N'In Review', N'Sprint 2 · 看板体验', N'leo@jira.local', N'leo@jira.local', 2, 3, 2, 2048, NULL),
    (N'DEMO', 10, N'迭代规划支持拖入 / 拖出迭代', N'Backlog 与迭代列表之间可以互相拖拽。', N'Story', N'Highest', N'To Do', N'Sprint 2 · 看板体验', N'maya@jira.local', N'admin@jira.local', 5, 8, 3, 1024, 6),
    (N'DEMO', 11, N'结束迭代时未完成问题回到 Backlog', N'已完成的保留在迭代里作为历史记录。', N'Task', N'High', N'To Do', N'Sprint 2 · 看板体验', N'admin@jira.local', N'maya@jira.local', 2, 8, 4, 2048, NULL),
    (N'DEMO', 12, N'评论显示相对时间', N'刚刚、5 分钟前、昨天、具体日期。', N'Task', N'Low', N'To Do', N'Sprint 2 · 看板体验', N'sofia@jira.local', N'sofia@jira.local', 1, 7, 5, 3072, NULL),
    (N'DEMO', 13, N'附件上传限制 10MB 并给出提示', N'超过上限时前端先拦截，服务端再兜底校验。', N'Task', N'Medium', N'Done', N'Sprint 2 · 看板体验', N'kai@jira.local', N'kai@jira.local', 1, 2, 1, 5120, NULL),
    (N'DEMO', 14, N'看板卡片显示故事点与评论数', N'卡片信息过密会看不清标题，保持三行以内。', N'Task', N'Low', N'In Progress', N'Sprint 2 · 看板体验', N'kai@jira.local', N'leo@jira.local', 2, 1, 0, 4096, NULL),
    (N'DEMO', 15, N'仪表盘：按类型 / 优先级分布', N'用条形图展示，鼠标悬停显示数量。', N'Story', N'High', N'To Do', N'Sprint 3 · 报表与打磨', N'maya@jira.local', N'maya@jira.local', 3, 9, 2, 4096, NULL),
    (N'DEMO', 16, N'仪表盘：最近 14 天新增趋势', N'按天统计新建问题数，突出峰值。', N'Task', N'Medium', N'To Do', N'Sprint 3 · 报表与打磨', N'leo@jira.local', N'leo@jira.local', 2, 9, 3, 5120, NULL),
    (N'DEMO', 17, N'导出当前筛选结果为 CSV', N'导出沿用列表页的筛选与排序。', N'Story', N'Medium', N'To Do', N'Sprint 3 · 报表与打磨', N'admin@jira.local', N'admin@jira.local', 3, 10, 4, 6144, NULL),
    (N'DEMO', 18, N'附件图片支持缩略图预览', N'点击缩略图在新标签页打开原图。', N'Task', N'Low', N'To Do', N'Sprint 3 · 报表与打磨', N'sofia@jira.local', N'sofia@jira.local', 2, 11, 5, 7168, NULL),
    (N'DEMO', 19, N'自定义列支持 WIP 上限提示', N'超过上限时列头变红，但不阻止拖拽。', N'Story', N'Medium', N'To Do', NULL, N'maya@jira.local', N'maya@jira.local', 3, 13, 6, 8192, NULL),
    (N'DEMO', 20, N'问题支持子任务与父级关联', N'Epic 下挂 Story，Story 下挂子任务。', N'Epic', N'High', N'To Do', NULL, NULL, N'admin@jira.local', 8, 12, 7, 9216, NULL),
    (N'DEMO', 21, N'评论 @ 提及成员', N'提及后给被提及人发站内提醒。', N'Story', N'Low', N'To Do', NULL, NULL, N'leo@jira.local', 3, 13, 8, 10240, NULL),
    (N'DEMO', 22, N'移动端看板横向滚动优化', N'窄屏下每次滑动一列，并吸顶列头。', N'Task', N'Low', N'To Do', NULL, N'sofia@jira.local', N'sofia@jira.local', 2, 12, 9, 11264, NULL),
    (N'DEMO', 23, N'登录失败次数限制与提示', N'同一 IP 每分钟最多 10 次尝试。', N'Bug', N'High', N'To Do', NULL, NULL, N'maya@jira.local', 2, 0, 0, 12288, NULL),
    (N'DEMO', 24, N'项目归档与恢复', N'归档后不出现在项目列表，数据保留。', N'Story', N'Low', N'To Do', NULL, N'admin@jira.local', N'admin@jira.local', 5, 11, 10, 13312, NULL),
    (N'OPS', 1, N'每日备份脚本失败告警', N'备份失败时发邮件并写入告警表。', N'Bug', N'Highest', N'In Progress', N'运维迭代 1', N'kai@jira.local', N'maya@jira.local', 2, 5, 0, 1024, 2),
    (N'OPS', 2, N'日志磁盘占用超过 80% 自动清理', N'保留最近 14 天，其余按大小滚动删除。', N'Task', N'High', N'In Progress', N'运维迭代 1', N'maya@jira.local', N'maya@jira.local', 3, 4, 1, 2048, NULL),
    (N'OPS', 3, N'监控面板接入 MSSQL 指标', N'展示 WAL 大小与 checkpoint 次数。', N'Task', N'Medium', N'To Do', NULL, NULL, N'kai@jira.local', 3, 9, 3, 1024, NULL),
    (N'OPS', 4, N'发布脚本支持回滚到上一个版本', N'保留最近两个版本的发布包。', N'Story', N'High', N'Done', NULL, N'maya@jira.local', N'maya@jira.local', 5, 12, 8, 1024, NULL),
    (N'OPS', 5, N'整理本地开发环境说明', N'一条命令启动 API 与前端。', N'Task', N'Low', N'To Do', NULL, NULL, N'admin@jira.local', 1, 10, 6, 2048, NULL);

INSERT INTO [Issues] (
    [ProjectId], [Number], [Title], [Description], [Type], [Priority], [ColumnId], [SprintId],
    [AssigneeId], [ReporterId], [Rank], [StoryPoints], [DueDate], [CreatedAtUtc], [UpdatedAtUtc], [CompletedAtUtc])
SELECT project.[Id],
       seed.[Num],
       seed.[Title],
       seed.[Description],
       seed.[Type],
       seed.[Priority],
       col.[Id],
       sprint.[Id],
       assignee.[Id],
       reporter.[Id],
       seed.[Rank],
       seed.[Points],
       CASE WHEN seed.[DueInDays] IS NULL THEN NULL ELSE DATEADD(day, CAST(seed.[DueInDays] AS INT), CAST(SYSUTCDATETIME() AS DATE)) END,
       DATEADD(day, -CAST(seed.[AgeDays] AS INT), SYSUTCDATETIME()),
       DATEADD(day, -CAST(seed.[UpdatedDays] AS INT), SYSUTCDATETIME()),
       CASE WHEN col.[Category] IN (N'Done',N'Closed') THEN DATEADD(day, -CAST(seed.[UpdatedDays] AS INT), SYSUTCDATETIME()) ELSE NULL END
FROM #_seed_issues seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [BoardColumns] col ON col.[ProjectId] = project.[Id] AND col.[Name] = seed.[ColumnName]
LEFT JOIN [Sprints] sprint ON sprint.[ProjectId] = project.[Id] AND sprint.[Name] = seed.[SprintName]
LEFT JOIN [Users] assignee ON assignee.[Email] = seed.[AssigneeEmail]
JOIN [Users] reporter ON reporter.[Email] = seed.[ReporterEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Issues] issue
    WHERE issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[Num]);

DROP TABLE #_seed_issues;

-- ---------------------------------------------------------------------------
-- 评论
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_comments;
CREATE TABLE #_seed_comments (ProjectKey NVARCHAR(MAX), IssueNum INT, AuthorEmail NVARCHAR(MAX), DaysAgo INT, Body NVARCHAR(MAX));

INSERT INTO #_seed_comments VALUES
    (N'DEMO', 5, N'leo@jira.local', 2, N'拖拽先做鼠标版本，触屏手势放到 Sprint 3。'),
    (N'DEMO', 5, N'maya@jira.local', 1, N'列顺序直接复用 SortOrder，不用再单独维护状态表。'),
    (N'DEMO', 7, N'sofia@jira.local', 2, N'优先级要用文字 + 色块，避免只靠颜色区分。'),
    (N'DEMO', 8, N'maya@jira.local', 1, N'再加一个「仅看我的问题」的快捷筛选。'),
    (N'DEMO', 13, N'kai@jira.local', 1, N'超过 10MB 在前端就拦住，别浪费一次上传。'),
    (N'DEMO', 2, N'admin@jira.local', 20, N'角色先做三档：Admin 管设置、Member 改问题、Viewer 只读。'),
    (N'OPS', 1, N'kai@jira.local', 3, N'日志里要能看到具体失败的库名和退出码。');

INSERT INTO [Comments] ([IssueId], [AuthorId], [Body], [CreatedAtUtc])
SELECT issue.[Id], author.[Id], seed.[Body], DATEADD(day, -CAST(seed.[DaysAgo] AS INT), SYSUTCDATETIME())
FROM #_seed_comments seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Issues] issue ON issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[IssueNum]
JOIN [Users] author ON author.[Email] = seed.[AuthorEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Comments] cm
    WHERE cm.[IssueId] = issue.[Id] AND cm.[Body] = seed.[Body]);

DROP TABLE #_seed_comments;

-- ---------------------------------------------------------------------------
-- 附件（内容存二进制，演示用纯文本）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS #_seed_attachments;
CREATE TABLE #_seed_attachments (ProjectKey NVARCHAR(MAX), IssueNum INT, UploaderEmail NVARCHAR(MAX), FileName NVARCHAR(MAX), ContentType NVARCHAR(MAX), Body NVARCHAR(MAX));

INSERT INTO #_seed_attachments VALUES
    (N'DEMO', 7, N'sofia@jira.local', N'issue-edit-wireframe.md', N'text/markdown',
     N'# 编辑弹窗线框图' + CHAR(10) + CHAR(10) + N'- 标题' + CHAR(10) + N'- 类型 / 优先级' + CHAR(10) + N'- 负责人 / 故事点' + CHAR(10) + N'- 所属迭代' + CHAR(10)),
    (N'DEMO', 13, N'kai@jira.local', N'upload-rules.txt', N'text/plain',
     N'附件上限 10 MB；允许任意类型；下载时使用原始文件名。' + CHAR(10));

INSERT INTO [Attachments] ([IssueId], [UploaderId], [FileName], [ContentType], [SizeBytes], [Content], [CreatedAtUtc])
SELECT issue.[Id], uploader.[Id], seed.[FileName], seed.[ContentType],
       DATALENGTH(CAST(seed.[Body] AS VARBINARY(MAX))), CAST(seed.[Body] AS VARBINARY(MAX)), DATEADD(day, -1, SYSUTCDATETIME())
FROM #_seed_attachments seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Issues] issue ON issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[IssueNum]
JOIN [Users] uploader ON uploader.[Email] = seed.[UploaderEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Attachments] attachment
    WHERE attachment.[IssueId] = issue.[Id] AND attachment.[FileName] = seed.[FileName]);

DROP TABLE #_seed_attachments;
