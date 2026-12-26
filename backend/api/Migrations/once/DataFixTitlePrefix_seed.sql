-- JIRA-9：issue 标题统一去掉开头的「KEY-NUMBER 」前缀，改由界面默认展示 key。
-- 幂等：仅当标题以本 issue 自己的「项目Key-编号 」开头时截掉该前缀，
-- 重复执行时标题已不含前缀，不会再变化；原本就是纯标题的数据不受影响。
-- SQL Server 的 LEN() 会忽略尾随空格，因此这里用 DATALENGTH / 2 精确计算
-- 「KEY-NUMBER 」前缀（含结尾分隔空格）的字符数，保证截掉完整前缀。
UPDATE [Issues]
SET [Title] = SUBSTRING(
    [Title],
    DATALENGTH((SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) + N'-' + CAST([Number] AS NVARCHAR(20)) + N' ') / 2 + 1,
    DATALENGTH([Title]) / 2
)
WHERE LEFT(
    [Title],
    DATALENGTH((SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) + N'-' + CAST([Number] AS NVARCHAR(20)) + N' ') / 2
) = (SELECT [Key] FROM [Projects] WHERE [Id] = [ProjectId]) + N'-' + CAST([Number] AS NVARCHAR(20)) + N' ';
