-- AP-360：Dependency 改单向存储（仅存「依赖方 → 被依赖方」，IssueId=依赖方，RelatedIssueId=被依赖方）。
-- 存量对称双写（(A,B) 与 (B,A) 各一行且 LinkType='Dependency'）归一：每对保留 Id 较小的一行
-- （建立关系时先写入的方向，即发起方依赖目标），删除反向重复行。脚本幂等，可重复执行。
DELETE [Reverse]
FROM [issues].[IssueLinks] AS [Reverse]
INNER JOIN [issues].[IssueLinks] AS [Forward]
    ON [Reverse].[IssueId] = [Forward].[RelatedIssueId]
   AND [Reverse].[RelatedIssueId] = [Forward].[IssueId]
WHERE [Reverse].[LinkType] = N'Dependency'
  AND [Forward].[LinkType] = N'Dependency'
  AND [Reverse].[Id] > [Forward].[Id];
