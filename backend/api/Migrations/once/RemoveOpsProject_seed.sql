-- 删除运维演示项目（OPS）及其全部关联数据（JIRA-43）。
-- 放在 DemoWorkspace_seed.sql 之后执行，避免每次启动把演示项目重新插回来；幂等，可重复执行。

-- 附件、评论、变更历史依赖问题，先删。
DELETE FROM [Attachments]
WHERE [IssueId] IN (
    SELECT [Id] FROM [Issues]
    WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS'));

DELETE FROM [Comments]
WHERE [IssueId] IN (
    SELECT [Id] FROM [Issues]
    WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS'));

DELETE FROM [IssueHistories]
WHERE [IssueId] IN (
    SELECT [Id] FROM [Issues]
    WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS'));

-- 问题依赖看板列，先于看板列删除。
DELETE FROM [Issues]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS');

DELETE FROM [Sprints]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS');

DELETE FROM [BoardColumns]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS');

DELETE FROM [ProjectMembers]
WHERE [ProjectId] = (SELECT [Id] FROM [Projects] WHERE [Key] = N'OPS');

DELETE FROM [Projects]
WHERE [Key] = N'OPS';
