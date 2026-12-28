-- AP-268 流程重构：新增「待发布 / Pending Release」状态列，并把待验收列名统一为 Pending Verification。
-- 目标六状态：Draft / Todo / In Progress / Pending Release / Pending Verification / Closed。
-- 口径：待发布只是新增一个类别，不算完成（IsDone 仍只含 PendingReview + Closed），因此这里只做列数据补齐，
--       不回填任何工单数据 —— 存量工单留在原列，由人工按新流程逐步推进。
-- 幂等：以「项目内是否已存在 PendingRelease 列」为闸门，重复执行不会再插入、不会再偏移 SortOrder。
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
      SELECT 1 FROM [BoardColumns] pr
      WHERE pr.[ProjectId] = col.[ProjectId]
        AND (pr.[Category] = N'PendingRelease' OR pr.[Name] = N'Pending Release'));

-- 2) 插入新列（WipLimit 留空：待发布不做在制品限制，等发版窗口由 Admin 推进）。
INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT anchor.[ProjectId], N'Pending Release', N'PendingRelease', anchor.[NewSort], NULL
FROM (
    SELECT base.[ProjectId], MAX(base.[SortOrder]) + 1 AS [NewSort]
    FROM [BoardColumns] base
    WHERE base.[Category] IN (N'Draft', N'Todo', N'InProgress')
    GROUP BY base.[ProjectId]
) anchor
WHERE NOT EXISTS (
    SELECT 1 FROM [BoardColumns] pr
    WHERE pr.[ProjectId] = anchor.[ProjectId]
      AND (pr.[Category] = N'PendingRelease' OR pr.[Name] = N'Pending Release'));

-- 3) 待验收列英文显示名统一：Pending Review / Done → Pending Verification（类别值 PendingReview 不变，
--    数据库存的是类别，改名零数据风险）。中文默认名「待验收」由前端 status-config 提供。
UPDATE [BoardColumns]
SET [Name] = N'Pending Verification'
WHERE [Category] = N'PendingReview'
  AND [Name] IN (N'Pending Review', N'Done');
