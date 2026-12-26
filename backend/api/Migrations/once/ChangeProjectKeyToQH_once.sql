-- QUANT-33：项目 Key 改为 QH、名称改为 QuantHub（/p/issues/QH-N），幂等。
UPDATE [Projects]
SET [Key] = N'QH',
    [Name] = N'QuantHub',
    [Description] = N'<p>repo: <a target="_blank" rel="noopener noreferrer" href="https://github.com/188867052/QuantHub">https://github.com/188867052/QuantHub</a></p>'
WHERE [Id] = 3 AND ([Key] <> N'QH' OR [Name] <> N'QuantHub');
