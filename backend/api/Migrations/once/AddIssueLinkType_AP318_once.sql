-- AP-321：为 AP-318 与其 Markdown 渲染依赖工单 AP-321 的既有相关工单关系标注「依赖」类型。
IF COL_LENGTH(N'[issues].[IssueLinks]', N'LinkType') IS NULL
    ALTER TABLE [issues].[IssueLinks] ADD [LinkType] NVARCHAR(32) NOT NULL DEFAULT (N'Related');

UPDATE [issues].[IssueLinks]
SET [LinkType] = N'Dependency'
WHERE [LinkType] = N'Related'
  AND (
       ([IssueId] = 3101 AND [RelatedIssueId] = 3104)
    OR ([IssueId] = 3104 AND [RelatedIssueId] = 3101)
  );
