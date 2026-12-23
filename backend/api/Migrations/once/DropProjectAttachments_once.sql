-- JIRA-55: 移除项目附件功能，清理线上遗留的 ProjectAttachments 表。
-- 幂等：IF EXISTS，重复执行不报错；issue 附件表 [Attachments] 保持不变。
DROP TABLE IF EXISTS [ProjectAttachments];
