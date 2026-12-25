-- AP-222: 状态类别统一为 Draft / Todo / InProgress / PendingReview / Closed，
-- 对应默认列名统一为 Draft / Todo / In Progress / Pending Review / Closed。
-- 幂等：只命中旧值，重复执行不再变化。
UPDATE [BoardColumns]
SET [Category] = N'PendingReview'
WHERE [Category] = N'Done';

UPDATE [BoardColumns]
SET [Name] = N'Pending Review'
WHERE [Name] = N'Done';

UPDATE [BoardColumns]
SET [Name] = N'Todo'
WHERE [Name] = N'To Do';
