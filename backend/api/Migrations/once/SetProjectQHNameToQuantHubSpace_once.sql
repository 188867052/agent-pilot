-- AP-162：QH 项目显示名改为「Quant Hub」。
-- 新增脚本而非修改已执行的 once 脚本，避免 SHA-256 校验和峰突导致服务启动失败。
UPDATE [Projects]
SET [Name] = N'Quant Hub'
WHERE [Id] = 3 AND [Key] = N'QH' AND [Name] <> N'Quant Hub';
