-- AP-365：补齐「待测试 / Testing」状态列（接续 PR #516 漏提交的迁移文件）。
-- 背景：once/_Order.txt 已登记本脚本，但文件缺失导致存量项目启动迁移报错
--       「references missing file 'AddTestingColumn_once.sql'」，存量项目看板缺少 Testing 列，
--       MigrationRunnerTests / McpServiceTests 两用例失败。
-- 语义：待测试列插在「待发布 / Pending Release」之后、「待验收 / Pending Verification」之前，
--       由 Release Agent 部署并线上校验后把工单从待发布推进到待测试，再由 TestAgent 正式环境验证。
-- 口径：Testing 不算完成（IsDone 仍只含 PendingReview + Closed）。
-- 存量项目统一补列，不回填任何工单数据；幂等闸门：项目内是否已存在 Testing 类别列。
-- 表名不带 schema 前缀：AP-270 拆 schema 后 dbo 下建了同名 SYNONYM（见 Tables/__Schemas.sql）。

-- 1) 先给新列腾位置：把「待发布」之后的列整体后移一位。
--    锚点取 PendingRelease 列的 SortOrder（新列紧随其后）；缺 PendingRelease 的历史项目
--    退化为 Draft/Todo/InProgress 三类最大 SortOrder，保证脚本仍可执行。
UPDATE col
SET col.[SortOrder] = col.[SortOrder] + 1
FROM [BoardColumns] col
JOIN (
    SELECT base.[ProjectId],
           COALESCE(MAX(CASE WHEN base.[Category] = N'PendingRelease' THEN base.[SortOrder] END),
                    MAX(CASE WHEN base.[Category] IN (N'Draft', N'Todo', N'InProgress') THEN base.[SortOrder] END))
           AS [AnchorSort]
    FROM [BoardColumns] base
    GROUP BY base.[ProjectId]
) anchor ON anchor.[ProjectId] = col.[ProjectId]
WHERE col.[SortOrder] > anchor.[AnchorSort]
  AND NOT EXISTS (
      SELECT 1 FROM [BoardColumns] t
      WHERE t.[ProjectId] = col.[ProjectId]
        AND (t.[Category] = N'Testing' OR t.[Name] = N'Testing'));

-- 2) 插入新列（WipLimit 留空：待测试不做在制品限制，由 TestAgent 验证后推进）。
INSERT INTO [BoardColumns] ([ProjectId], [Name], [Category], [SortOrder], [WipLimit])
SELECT anchor.[ProjectId], N'Testing', N'Testing', anchor.[AnchorSort] + 1, NULL
FROM (
    SELECT base.[ProjectId],
           COALESCE(MAX(CASE WHEN base.[Category] = N'PendingRelease' THEN base.[SortOrder] END),
                    MAX(CASE WHEN base.[Category] IN (N'Draft', N'Todo', N'InProgress') THEN base.[SortOrder] END))
           AS [AnchorSort]
    FROM [BoardColumns] base
    GROUP BY base.[ProjectId]
) anchor
WHERE anchor.[AnchorSort] IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM [BoardColumns] t
      WHERE t.[ProjectId] = anchor.[ProjectId]
        AND (t.[Category] = N'Testing' OR t.[Name] = N'Testing'));
