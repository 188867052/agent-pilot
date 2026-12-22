-- JIRA-13 数据修复：批量精简 QUANT / SSO / WORKSPACE 项目 issue 描述为纯需求。
-- 原描述（含变更时间/范围/内容/验证等过程信息）备份到该 issue 的 comment，
-- description 改为 title（title 即一句话需求）。JIRA / OPS 项目已是纯需求，不处理。
-- 幂等：以「原描述备份（JIRA-13）」comment 为标记，已备份的不再重复插入；
--       description 已是纯需求（短、无过程标记）的不再改动。放在种子顺序末尾。

-- 1) 备份原描述到 comment（作者用 Agent，避免显示陈晓邮箱）。
INSERT INTO [Comments] ([IssueId], [AuthorId], [Body], [CreatedAtUtc])
SELECT i.[Id],
       (SELECT [Id] FROM [Users] WHERE [Email] = 'agent@sso.com'),
       '原描述备份（JIRA-13）：' || char(10) || i.[Description],
       datetime('now')
FROM [Issues] i
JOIN [Projects] p ON i.[ProjectId] = p.[Id]
WHERE p.[Key] IN ('QUANT', 'SSO', 'WORKSPACE')
  AND i.[Description] IS NOT NULL
  AND (length(i.[Description]) > 80
       OR i.[Description] LIKE '%变更时间%'
       OR i.[Description] LIKE '%范围：%'
       OR i.[Description] LIKE '%影响范围%'
       OR i.[Description] LIKE '%内容：%'
       OR i.[Description] LIKE '%DATAFIX%')
  AND NOT EXISTS (
      SELECT 1 FROM [Comments] c
      WHERE c.[IssueId] = i.[Id] AND c.[Body] LIKE '原描述备份（JIRA-13）：%'
  )
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = 'agent@sso.com');

-- 2) 把 description 精简为 title（纯需求）。
UPDATE [Issues]
SET [Description] = [Title]
WHERE [Id] IN (
    SELECT i.[Id] FROM [Issues] i
    JOIN [Projects] p ON i.[ProjectId] = p.[Id]
    WHERE p.[Key] IN ('QUANT', 'SSO', 'WORKSPACE')
      AND i.[Description] IS NOT NULL
      AND (length(i.[Description]) > 80
           OR i.[Description] LIKE '%变更时间%'
           OR i.[Description] LIKE '%范围：%'
           OR i.[Description] LIKE '%影响范围%'
           OR i.[Description] LIKE '%内容：%'
           OR i.[Description] LIKE '%DATAFIX%')
);
