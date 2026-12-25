-- AP-228：清理页面上仍显示的 jira 字样——把历史演示账号的 @jira.local 邮箱改为 @agentpilot.local。
-- 幂等：只替换仍以 @jira.local 结尾的邮箱；与 SSO 账号（@sso.com）及现有数据互不影响。
UPDATE [Users]
SET [Email] = LEFT([Email], LEN([Email]) - LEN(N'@jira.local')) + N'@agentpilot.local'
WHERE [Email] LIKE N'%@jira.local';
