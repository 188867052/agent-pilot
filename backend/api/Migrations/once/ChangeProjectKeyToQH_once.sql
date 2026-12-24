-- QUANT-33 / AP-162：项目 Key 改为 QH、名称改为 Quant Hub（/p/issues/QH-N），幂等。
UPDATE [Projects]
SET [Key] = 'QH',
    [Name] = 'Quant Hub',
    [Description] = '<p>repo: <a target="_blank" rel="noopener noreferrer" href="https://github.com/188867052/QuantHub">https://github.com/188867052/QuantHub</a></p>'
WHERE [Id] = 3 AND ([Key] <> 'QH' OR [Name] <> 'Quant Hub');
