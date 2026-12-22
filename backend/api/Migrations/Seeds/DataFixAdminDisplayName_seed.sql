-- JIRA-21 追加需求：界面上显示 Admin / Agent，不要显示邮箱。
-- 幂等：仅当 admin@sso.com / agent@sso.com 的 DisplayName 仍等于邮箱（或为空）时改为友好名；
-- 已经是目标值或人工改过的显示名不会被覆盖，重复执行不再变化。
UPDATE [Users]
SET [DisplayName] = 'Admin'
WHERE LOWER([Email]) = 'admin@sso.com'
  AND ([DisplayName] IS NULL OR [DisplayName] = [Email] OR LENGTH(TRIM([DisplayName])) = 0);

UPDATE [Users]
SET [DisplayName] = 'Agent'
WHERE LOWER([Email]) = 'agent@sso.com'
  AND ([DisplayName] IS NULL OR [DisplayName] = [Email] OR LENGTH(TRIM([DisplayName])) = 0);
