-- AP-317：一次扫描完成每个项目的工单状态计数与成员数，替代 ProjectService.ListAsync
-- 对每个项目重复生成的 9 个相关子查询（Issues × BoardColumns / ProjectMembers）。
CREATE OR ALTER VIEW [dbo].[vwProjectIssueStats] AS
SELECT
    p.[Id] AS [ProjectId],
    COUNT(i.[Id]) AS [IssueCount],
    COUNT(i.[Id]) - COUNT(CASE WHEN c.[Category] IN (N'PendingReview', N'Closed') THEN 1 END) AS [OpenIssueCount],
    COUNT(CASE WHEN c.[Category] = N'Todo' THEN 1 END) AS [TodoCount],
    COUNT(CASE WHEN c.[Category] = N'InProgress' THEN 1 END) AS [InProgressCount],
    COUNT(CASE WHEN c.[Category] = N'WaitingReply' THEN 1 END) AS [WaitingReplyCount],
    COUNT(CASE WHEN c.[Category] = N'PendingRelease' THEN 1 END) AS [PendingReleaseCount],
    COUNT(CASE WHEN c.[Category] = N'Testing' THEN 1 END) AS [TestingCount],
    COUNT(CASE WHEN c.[Category] = N'PendingReview' THEN 1 END) AS [DoneCount],
    COUNT(CASE WHEN c.[Category] = N'Closed' THEN 1 END) AS [CloseCount],
    (SELECT COUNT(*) FROM [projects].[ProjectMembers] pm WHERE pm.[ProjectId] = p.[Id]) AS [MemberCount]
FROM [projects].[Projects] p
LEFT JOIN [issues].[Issues] i ON i.[ProjectId] = p.[Id]
LEFT JOIN [projects].[BoardColumns] c ON c.[Id] = i.[ColumnId]
GROUP BY p.[Id];
