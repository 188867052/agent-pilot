-- AP-374: platform admin model. Mark built-in admin accounts as platform admins.
-- Idempotent: only sets IsPlatformAdmin = 1 for the target emails.
UPDATE [Users]
SET [IsPlatformAdmin] = 1
WHERE LOWER([Email]) IN (N'admin@jira.local', N'admin@agentpilot.local', N'admin@sso.com');
