-- 删除 Jira Lite 演示项目（DEMO）及其全部关联数据。
-- 放在 DemoWorkspace_seed.sql 之后执行，避免每次启动把演示项目重新插回来；幂等，可重复执行。

-- 附件与评论依赖问题，先删。
DELETE FROM [Attachments]
WHERE [IssueId] IN (
    SELECT [Id] FROM [Issues]
    WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO'));

DELETE FROM [Comments]
WHERE [IssueId] IN (
    SELECT [Id] FROM [Issues]
    WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO'));

-- 问题依赖看板列，先于看板列删除。
DELETE FROM [Issues]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO');

DELETE FROM [Sprints]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO');

DELETE FROM [BoardColumns]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO');

DELETE FROM [ProjectMembers]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'DEMO');

DELETE FROM [Projects]
WHERE [Key] = N'DEMO';
