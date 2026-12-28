-- AP-283：在「进行中」与「待发布」之间新增「待回复 / Waiting Reply」状态列。
-- 语义：Agent 处理中提出需要人工答复的问题（需求口径 / 截图环境补充 / 方案取舍）而暂停，等待人工回复。
-- 口径：待回复不算完成（IsDone 仍只含 PendingReview + Closed），仍计入 OpenIssueCount；
--       超期自动回退（StaleIssueAutomationService）只作用于 InProgress，不会回退待回复工单。
-- 存量项目统一补列，不回填任何工单数据；幂等闸门：项目内是否已存在 WaitingReply 类别列。
-- 表名不带 schema 前缀：AP-270 拆 schema 后 dbo 下建了同名 SYNONYM（见 Tables/__Schemas.sql）。

-- 1) 先给新列腾位置：把「新列应处的位置」及其之后的列整体后移一位。
--    锚点取 Draft/Todo/InProgress 三类里的最大 SortOrder，兼容历史项目缺 In Progress 列的情况。
UPDATE col
SET col.[SortOrder] = col.[SortOrder] + 1
FROM [BoardColumns] col
JOIN (
    SELECT base.[ProjectId], MAX(base.[SortOrder]) + 1 AS [NewSort]
    FROM [BoardColumns] base
    WHERE base.[Category] IN (N'Draft', N'Todo', N'InProgress')
    GROUP BY base.[ProjectId]
) anchor ON anchor.[ProjectId] = col.[ProjectId]
WHERE col.[SortOrder] >= anchor.[NewSort]
  AND NOT EXISTS (
      SELECT 1 FROM [BoardColumns] wr
      WHERE wr.[ProjectId] = col.[ProjectId]
        AND (wr.[Category] = N'WaitingReply' OR wr.[Name] = N'Waiting Reply'));

-- 2) 插入新列（WipLimit 留空：等待回复不受在制品限制，由人工答复后 Agent 移回进行中）。
INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT anchor.[ProjectId], N'Waiting Reply', N'WaitingReply', anchor.[NewSort], NULL
FROM (
    SELECT base.[ProjectId], MAX(base.[SortOrder]) + 1 AS [NewSort]
    FROM [BoardColumns] base
    WHERE base.[Category] IN (N'Draft', N'Todo', N'InProgress')
    GROUP BY base.[ProjectId]
) anchor
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] wr
    WHERE wr.[ProjectId] = anchor.[ProjectId]
      AND (wr.[Category] = N'WaitingReply' OR wr.[Name] = N'Waiting Reply'));
