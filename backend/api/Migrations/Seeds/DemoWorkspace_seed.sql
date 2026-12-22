-- 演示工作区：两个项目、成员、工作流列、迭代、问题、评论、附件。
-- 全部采用“存在即跳过”的写法：种子只在库为空时生效，之后用户在界面上的修改不会被启动流程覆盖。

-- ---------------------------------------------------------------------------
-- 项目
-- ---------------------------------------------------------------------------
INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'DEMO',
       'Jira Lite 演示项目',
       '可以直接点开体验的看板项目：登录、拖拽改状态、迭代规划、报表统计都在这里。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'admin@jira.local'),
       datetime('now', '-30 days')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'DEMO');

INSERT INTO [Projects] ([Key], [Name], [Description], [LeadUserId], [CreatedAtUtc])
SELECT 'OPS',
       '平台运维',
       '基础设施与运维工单：备份、监控、发布流程。',
       (SELECT [Id] FROM [Users] WHERE [Email] = 'maya@jira.local'),
       datetime('now', '-26 days')
WHERE NOT EXISTS (SELECT 1 FROM [Projects] WHERE [Key] = 'OPS');

-- ---------------------------------------------------------------------------
-- 成员
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_members;
CREATE TEMP TABLE _seed_members (ProjectKey TEXT, Email TEXT, Role TEXT, DaysAgo INTEGER);

INSERT INTO _seed_members VALUES
    ('DEMO', 'admin@jira.local', 'Admin', 30),
    ('DEMO', 'maya@jira.local', 'Admin', 28),
    ('DEMO', 'leo@jira.local', 'Member', 27),
    ('DEMO', 'sofia@jira.local', 'Member', 25),
    ('DEMO', 'kai@jira.local', 'Member', 20),
    ('OPS', 'maya@jira.local', 'Admin', 26),
    ('OPS', 'admin@jira.local', 'Member', 24),
    ('OPS', 'kai@jira.local', 'Member', 18);

INSERT INTO [ProjectMembers] ([ProjectId], [UserId], [Role], [JoinedAtUtc])
SELECT project.[Id], account.[Id], seed.[Role], datetime('now', '-' || seed.[DaysAgo] || ' days')
FROM _seed_members seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Users] account ON account.[Email] = seed.[Email]
WHERE NOT EXISTS (
    SELECT 1 FROM [ProjectMembers] member
    WHERE member.[ProjectId] = project.[Id] AND member.[UserId] = account.[Id]);

DROP TABLE temp._seed_members;

-- ---------------------------------------------------------------------------
-- 工作流列（= 状态）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_columns;
CREATE TEMP TABLE _seed_columns (ProjectKey TEXT, Name TEXT, Category TEXT, SortOrder INTEGER, WipLimit INTEGER);

INSERT INTO _seed_columns VALUES
    ('DEMO', 'Draft', 'Draft', 0, NULL),
    ('DEMO', 'To Do', 'Todo', 1, NULL),
    ('DEMO', 'In Progress', 'InProgress', 2, 3),
    ('DEMO', 'In Review', 'InProgress', 3, 3),
    ('DEMO', 'Verify', 'Done', 4, NULL),
    ('DEMO', 'Close', 'Closed', 5, NULL),
    ('OPS', 'Draft', 'Draft', 0, NULL),
    ('OPS', 'To Do', 'Todo', 1, NULL),
    ('OPS', 'In Progress', 'InProgress', 2, 2),
    ('OPS', 'Verify', 'Done', 3, NULL),
    ('OPS', 'Close', 'Closed', 4, NULL);

INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT project.[Id], seed.[Name], seed.[Category], seed.[SortOrder], seed.[WipLimit]
FROM _seed_columns seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] column
    WHERE column.[ProjectId] = project.[Id] AND column.[Name] = seed.[Name]);

DROP TABLE temp._seed_columns;

-- ---------------------------------------------------------------------------
-- 迭代
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_sprints;
CREATE TEMP TABLE _seed_sprints (ProjectKey TEXT, Name TEXT, Goal TEXT, State TEXT, StartOffset INTEGER, EndOffset INTEGER);

INSERT INTO _seed_sprints VALUES
    ('DEMO', 'Sprint 1 · 基础框架', '打通登录、项目成员与问题模型。', 'Completed', -21, -7),
    ('DEMO', 'Sprint 2 · 看板体验', '让拖拽、筛选与迭代规划真正好用。', 'Active', -6, 4),
    ('DEMO', 'Sprint 3 · 报表与打磨', '补齐仪表盘与导出能力。', 'Future', 6, 20),
    ('OPS', '运维迭代 1', '把备份与监控告警补齐。', 'Future', 2, 16);

INSERT INTO [Sprints] ([ProjectId], [Name], [Goal], [State], [StartDate], [EndDate], [CreatedAtUtc])
SELECT project.[Id], seed.[Name], seed.[Goal], seed.[State],
       date('now', '+' || seed.[StartOffset] || ' days'),
       date('now', '+' || seed.[EndOffset] || ' days'),
       datetime('now', '-22 days')
FROM _seed_sprints seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
WHERE NOT EXISTS (
    SELECT 1 FROM [Sprints] sprint
    WHERE sprint.[ProjectId] = project.[Id] AND sprint.[Name] = seed.[Name]);

DROP TABLE temp._seed_sprints;

-- ---------------------------------------------------------------------------
-- 问题
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_issues;
CREATE TEMP TABLE _seed_issues (
    ProjectKey TEXT,
    Num INTEGER,
    Title TEXT,
    Description TEXT,
    Type TEXT,
    Priority TEXT,
    ColumnName TEXT,
    SprintName TEXT,
    AssigneeEmail TEXT,
    ReporterEmail TEXT,
    Points INTEGER,
    AgeDays INTEGER,
    UpdatedDays INTEGER,
    Rank REAL,
    DueInDays INTEGER);

INSERT INTO _seed_issues VALUES
    ('DEMO', 1, '支持邮箱密码登录并签发 JWT', '登录成功后签发 8 小时有效的 token，前端存 localStorage。', 'Task', 'High', 'Verify', 'Sprint 1 · 基础框架', 'admin@jira.local', 'maya@jira.local', 3, 26, 20, 1024, NULL),
    ('DEMO', 2, '搭建项目 / 成员数据模型', '项目含标识、名称、负责人；成员分 Admin、Member、Viewer 三档。', 'Story', 'Medium', 'Verify', 'Sprint 1 · 基础框架', 'maya@jira.local', 'admin@jira.local', 5, 24, 19, 2048, NULL),
    ('DEMO', 3, '把看板列定义为状态', '列即状态，用户可增删列来自定义工作流。', 'Story', 'High', 'Verify', 'Sprint 1 · 基础框架', 'admin@jira.local', 'leo@jira.local', 2, 22, 18, 3072, NULL),
    ('DEMO', 4, '登录页回车提交与错误提示', '邮箱格式错误或密码错误时给出明确提示。', 'Bug', 'Medium', 'Verify', 'Sprint 1 · 基础框架', 'sofia@jira.local', 'sofia@jira.local', 1, 21, 17, 4096, NULL),
    ('DEMO', 5, '看板支持拖拽修改状态', '卡片可以拖到任意列，落点决定列内顺序。', 'Story', 'Highest', 'In Progress', 'Sprint 2 · 看板体验', 'leo@jira.local', 'admin@jira.local', 5, 6, 1, 1024, 3),
    ('DEMO', 6, '拖拽后只写 Rank，避免整列重排', '取相邻两条 Rank 的中点，减少并发写冲突。', 'Task', 'High', 'In Progress', 'Sprint 2 · 看板体验', 'leo@jira.local', 'leo@jira.local', 3, 6, 1, 2048, 4),
    ('DEMO', 7, '问题编辑弹窗支持类型与优先级', '类型 Task、Bug、Story、Epic，优先级五档。', 'Story', 'Medium', 'In Progress', 'Sprint 2 · 看板体验', 'sofia@jira.local', 'maya@jira.local', 3, 5, 0, 3072, 2),
    ('DEMO', 8, '列表视图按负责人 / 类型筛选', '筛选条件组合生效，并显示命中数量。', 'Task', 'High', 'In Review', 'Sprint 2 · 看板体验', 'maya@jira.local', 'maya@jira.local', 3, 4, 1, 1024, 5),
    ('DEMO', 9, '筛选条件写入 URL 便于分享', '刷新或粘贴链接后仍保持同一批筛选结果。', 'Task', 'Medium', 'In Review', 'Sprint 2 · 看板体验', 'leo@jira.local', 'leo@jira.local', 2, 3, 2, 2048, NULL),
    ('DEMO', 10, '迭代规划支持拖入 / 拖出迭代', 'Backlog 与迭代列表之间可以互相拖拽。', 'Story', 'Highest', 'To Do', 'Sprint 2 · 看板体验', 'maya@jira.local', 'admin@jira.local', 5, 8, 3, 1024, 6),
    ('DEMO', 11, '结束迭代时未完成问题回到 Backlog', '已完成的保留在迭代里作为历史记录。', 'Task', 'High', 'To Do', 'Sprint 2 · 看板体验', 'admin@jira.local', 'maya@jira.local', 2, 8, 4, 2048, NULL),
    ('DEMO', 12, '评论显示相对时间', '刚刚、5 分钟前、昨天、具体日期。', 'Task', 'Low', 'To Do', 'Sprint 2 · 看板体验', 'sofia@jira.local', 'sofia@jira.local', 1, 7, 5, 3072, NULL),
    ('DEMO', 13, '附件上传限制 10MB 并给出提示', '超过上限时前端先拦截，服务端再兜底校验。', 'Task', 'Medium', 'Verify', 'Sprint 2 · 看板体验', 'kai@jira.local', 'kai@jira.local', 1, 2, 1, 5120, NULL),
    ('DEMO', 14, '看板卡片显示故事点与评论数', '卡片信息过密会看不清标题，保持三行以内。', 'Task', 'Low', 'In Progress', 'Sprint 2 · 看板体验', 'kai@jira.local', 'leo@jira.local', 2, 1, 0, 4096, NULL),
    ('DEMO', 15, '仪表盘：按类型 / 优先级分布', '用条形图展示，鼠标悬停显示数量。', 'Story', 'High', 'To Do', 'Sprint 3 · 报表与打磨', 'maya@jira.local', 'maya@jira.local', 3, 9, 2, 4096, NULL),
    ('DEMO', 16, '仪表盘：最近 14 天新增趋势', '按天统计新建问题数，突出峰值。', 'Task', 'Medium', 'To Do', 'Sprint 3 · 报表与打磨', 'leo@jira.local', 'leo@jira.local', 2, 9, 3, 5120, NULL),
    ('DEMO', 17, '导出当前筛选结果为 CSV', '导出沿用列表页的筛选与排序。', 'Story', 'Medium', 'To Do', 'Sprint 3 · 报表与打磨', 'admin@jira.local', 'admin@jira.local', 3, 10, 4, 6144, NULL),
    ('DEMO', 18, '附件图片支持缩略图预览', '点击缩略图在新标签页打开原图。', 'Task', 'Low', 'To Do', 'Sprint 3 · 报表与打磨', 'sofia@jira.local', 'sofia@jira.local', 2, 11, 5, 7168, NULL),
    ('DEMO', 19, '自定义列支持 WIP 上限提示', '超过上限时列头变红，但不阻止拖拽。', 'Story', 'Medium', 'To Do', NULL, 'maya@jira.local', 'maya@jira.local', 3, 13, 6, 8192, NULL),
    ('DEMO', 20, '问题支持子任务与父级关联', 'Epic 下挂 Story，Story 下挂子任务。', 'Epic', 'High', 'To Do', NULL, NULL, 'admin@jira.local', 8, 12, 7, 9216, NULL),
    ('DEMO', 21, '评论 @ 提及成员', '提及后给被提及人发站内提醒。', 'Story', 'Low', 'To Do', NULL, NULL, 'leo@jira.local', 3, 13, 8, 10240, NULL),
    ('DEMO', 22, '移动端看板横向滚动优化', '窄屏下每次滑动一列，并吸顶列头。', 'Task', 'Low', 'To Do', NULL, 'sofia@jira.local', 'sofia@jira.local', 2, 12, 9, 11264, NULL),
    ('DEMO', 23, '登录失败次数限制与提示', '同一 IP 每分钟最多 10 次尝试。', 'Bug', 'High', 'To Do', NULL, NULL, 'maya@jira.local', 2, 0, 0, 12288, NULL),
    ('DEMO', 24, '项目归档与恢复', '归档后不出现在项目列表，数据保留。', 'Story', 'Low', 'To Do', NULL, 'admin@jira.local', 'admin@jira.local', 5, 11, 10, 13312, NULL),
    ('OPS', 1, '每日备份脚本失败告警', '备份失败时发邮件并写入告警表。', 'Bug', 'Highest', 'In Progress', '运维迭代 1', 'kai@jira.local', 'maya@jira.local', 2, 5, 0, 1024, 2),
    ('OPS', 2, '日志磁盘占用超过 80% 自动清理', '保留最近 14 天，其余按大小滚动删除。', 'Task', 'High', 'In Progress', '运维迭代 1', 'maya@jira.local', 'maya@jira.local', 3, 4, 1, 2048, NULL),
    ('OPS', 3, '监控面板接入 SQLite WAL 指标', '展示 WAL 大小与 checkpoint 次数。', 'Task', 'Medium', 'To Do', NULL, NULL, 'kai@jira.local', 3, 9, 3, 1024, NULL),
    ('OPS', 4, '发布脚本支持回滚到上一个版本', '保留最近两个版本的发布包。', 'Story', 'High', 'Verify', NULL, 'maya@jira.local', 'maya@jira.local', 5, 12, 8, 1024, NULL),
    ('OPS', 5, '整理本地开发环境说明', '一条命令启动 API 与前端。', 'Task', 'Low', 'To Do', NULL, NULL, 'admin@jira.local', 1, 10, 6, 2048, NULL);

INSERT INTO [Issues] (
    [ProjectId], [Number], [Title], [Description], [Type], [Priority], [ColumnId], [SprintId],
    [AssigneeId], [ReporterId], [Rank], [StoryPoints], [DueDate], [CreatedAtUtc], [UpdatedAtUtc], [CompletedAtUtc])
SELECT project.[Id],
       seed.[Num],
       seed.[Title],
       seed.[Description],
       seed.[Type],
       seed.[Priority],
       column.[Id],
       sprint.[Id],
       assignee.[Id],
       reporter.[Id],
       seed.[Rank],
       seed.[Points],
       CASE WHEN seed.[DueInDays] IS NULL THEN NULL ELSE date('now', '+' || seed.[DueInDays] || ' days') END,
       datetime('now', '-' || seed.[AgeDays] || ' days'),
       datetime('now', '-' || seed.[UpdatedDays] || ' days'),
       CASE WHEN column.[Category] IN ('Done','Closed') THEN datetime('now', '-' || seed.[UpdatedDays] || ' days') ELSE NULL END
FROM _seed_issues seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [BoardColumns] column ON column.[ProjectId] = project.[Id] AND column.[Name] = seed.[ColumnName]
LEFT JOIN [Sprints] sprint ON sprint.[ProjectId] = project.[Id] AND sprint.[Name] = seed.[SprintName]
LEFT JOIN [Users] assignee ON assignee.[Email] = seed.[AssigneeEmail]
JOIN [Users] reporter ON reporter.[Email] = seed.[ReporterEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Issues] issue
    WHERE issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[Num]);

DROP TABLE temp._seed_issues;

-- ---------------------------------------------------------------------------
-- 评论
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_comments;
CREATE TEMP TABLE _seed_comments (ProjectKey TEXT, IssueNum INTEGER, AuthorEmail TEXT, DaysAgo INTEGER, Body TEXT);

INSERT INTO _seed_comments VALUES
    ('DEMO', 5, 'leo@jira.local', 2, '拖拽先做鼠标版本，触屏手势放到 Sprint 3。'),
    ('DEMO', 5, 'maya@jira.local', 1, '列顺序直接复用 SortOrder，不用再单独维护状态表。'),
    ('DEMO', 7, 'sofia@jira.local', 2, '优先级要用文字 + 色块，避免只靠颜色区分。'),
    ('DEMO', 8, 'maya@jira.local', 1, '再加一个「仅看我的问题」的快捷筛选。'),
    ('DEMO', 13, 'kai@jira.local', 1, '超过 10MB 在前端就拦住，别浪费一次上传。'),
    ('DEMO', 2, 'admin@jira.local', 20, '角色先做三档：Admin 管设置、Member 改问题、Viewer 只读。'),
    ('OPS', 1, 'kai@jira.local', 3, '日志里要能看到具体失败的库名和退出码。');

INSERT INTO [Comments] ([IssueId], [AuthorId], [Body], [CreatedAtUtc])
SELECT issue.[Id], author.[Id], seed.[Body], datetime('now', '-' || seed.[DaysAgo] || ' days')
FROM _seed_comments seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Issues] issue ON issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[IssueNum]
JOIN [Users] author ON author.[Email] = seed.[AuthorEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Comments] comment
    WHERE comment.[IssueId] = issue.[Id] AND comment.[Body] = seed.[Body]);

DROP TABLE temp._seed_comments;

-- ---------------------------------------------------------------------------
-- 附件（内容存 BLOB，演示用纯文本）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS temp._seed_attachments;
CREATE TEMP TABLE _seed_attachments (ProjectKey TEXT, IssueNum INTEGER, UploaderEmail TEXT, FileName TEXT, ContentType TEXT, Body TEXT);

INSERT INTO _seed_attachments VALUES
    ('DEMO', 7, 'sofia@jira.local', 'issue-edit-wireframe.md', 'text/markdown',
     '# 编辑弹窗线框图' || char(10) || char(10) || '- 标题' || char(10) || '- 类型 / 优先级' || char(10) || '- 负责人 / 故事点' || char(10) || '- 所属迭代' || char(10)),
    ('DEMO', 13, 'kai@jira.local', 'upload-rules.txt', 'text/plain',
     '附件上限 10 MB；允许任意类型；下载时使用原始文件名。' || char(10));

INSERT INTO [Attachments] ([IssueId], [UploaderId], [FileName], [ContentType], [SizeBytes], [Content], [CreatedAtUtc])
SELECT issue.[Id], uploader.[Id], seed.[FileName], seed.[ContentType],
       length(CAST(seed.[Body] AS BLOB)), CAST(seed.[Body] AS BLOB), datetime('now', '-1 days')
FROM _seed_attachments seed
JOIN [Projects] project ON project.[Key] = seed.[ProjectKey]
JOIN [Issues] issue ON issue.[ProjectId] = project.[Id] AND issue.[Number] = seed.[IssueNum]
JOIN [Users] uploader ON uploader.[Email] = seed.[UploaderEmail]
WHERE NOT EXISTS (
    SELECT 1 FROM [Attachments] attachment
    WHERE attachment.[IssueId] = issue.[Id] AND attachment.[FileName] = seed.[FileName]);

DROP TABLE temp._seed_attachments;
