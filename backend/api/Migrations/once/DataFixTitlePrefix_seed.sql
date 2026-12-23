-- JIRA-9：issue 标题统一去掉开头的「KEY-NUMBER 」前缀，改由界面默认展示 key。
-- 幂等：仅当标题以本 issue 自己的「项目Key-编号 」开头时截掉该前缀，
-- 重复执行时标题已不含前缀，不会再变化；原本就是纯标题的数据不受影响。
UPDATE [Issues]
SET [Title] = SUBSTR(
    [Title],
    LENGTH((SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) || '-' || CAST([Number] AS TEXT) || ' ') + 1
)
WHERE SUBSTR(
    [Title],
    1,
    LENGTH((SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) || '-' || CAST([Number] AS TEXT) || ' ')
) = (SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) || '-' || CAST([Number] AS TEXT) || ' ';
