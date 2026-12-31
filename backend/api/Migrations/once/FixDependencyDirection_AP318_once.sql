-- AP-361：校正 AddIssueLinkType_AP318_once.sql 按自增 ID 3101/3104 硬编码标注的「依赖」关系。
-- 背景：原脚本已在线上执行并受 __MigrationLogs checksum 锁定，不得修改；在测试库/重建库中
--       3101/3104 不对应 AP-318/AP-321，会误标或漏标。本脚本按业务 key（项目 Key + 工单 Number）
--       定位 AP-318 → AP-321 的单向 Dependency（AP-360 口径），并还原被硬编码 ID 误标的行。
-- 幂等：可重复执行，不修改任何已执行 once 脚本，不新增字段或索引。
SET NOCOUNT ON;

DECLARE @Src INT, @Dst INT, @UserId INT;
SELECT @Src = i.[Id]
FROM [issues].[Issues] AS i
INNER JOIN [projects].[Projects] AS p ON p.[Id] = i.[ProjectId]
WHERE p.[Key] = N'AP' AND i.[Number] = 318;

SELECT @Dst = i.[Id]
FROM [issues].[Issues] AS i
INNER JOIN [projects].[Projects] AS p ON p.[Id] = i.[ProjectId]
WHERE p.[Key] = N'AP' AND i.[Number] = 321;

SELECT @UserId = MIN([Id]) FROM [auth].[Users];

-- 1) 还原硬编码 3101/3104 误标：仅当这两个 ID 不对应 AP-318/AP-321 业务组合。
IF @Src IS NULL OR @Dst IS NULL OR @Src <> 3101 OR @Dst <> 3104
BEGIN
    UPDATE [issues].[IssueLinks]
    SET [LinkType] = N'Related'
    WHERE [LinkType] = N'Dependency'
      AND (( [IssueId] = 3101 AND [RelatedIssueId] = 3104)
        OR ( [IssueId] = 3104 AND [RelatedIssueId] = 3101));
END;

-- 2) 按业务 key 确保 AP-318 → AP-321 单向 Dependency（兼容 AP-360 单向存储）。
IF @Src IS NOT NULL AND @Dst IS NOT NULL
BEGIN
    -- 反向依赖归一为 Related 或删除（若正向不存在则把反向翻转为正向）。
    IF EXISTS (SELECT 1 FROM [issues].[IssueLinks] WHERE [IssueId] = @Src AND [RelatedIssueId] = @Dst)
    BEGIN
        DELETE FROM [issues].[IssueLinks]
        WHERE [IssueId] = @Dst AND [RelatedIssueId] = @Src AND [LinkType] = N'Dependency';

        UPDATE [issues].[IssueLinks]
        SET [LinkType] = N'Dependency'
        WHERE [IssueId] = @Src AND [RelatedIssueId] = @Dst AND [LinkType] <> N'Dependency';
    END
    ELSE IF EXISTS (SELECT 1 FROM [issues].[IssueLinks] WHERE [IssueId] = @Dst AND [RelatedIssueId] = @Src)
    BEGIN
        DELETE FROM [issues].[IssueLinks]
        WHERE [IssueId] = @Dst AND [RelatedIssueId] = @Src;

        IF @UserId IS NOT NULL
            INSERT INTO [issues].[IssueLinks] ([IssueId], [RelatedIssueId], [CreatedById], [LinkType], [CreatedAtUtc])
            VALUES (@Src, @Dst, @UserId, N'Dependency', SYSUTCDATETIME());
    END
    ELSE IF @UserId IS NOT NULL
    BEGIN
        INSERT INTO [issues].[IssueLinks] ([IssueId], [RelatedIssueId], [CreatedById], [LinkType], [CreatedAtUtc])
        VALUES (@Src, @Dst, @UserId, N'Dependency', SYSUTCDATETIME());
    END;
END;
