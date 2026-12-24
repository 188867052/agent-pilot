-- AP-164：服务管理：唯一的定时任务（超时未更新 In Progress 自动回退）配置，单行表 Id=1。
CREATE TABLE IF NOT EXISTS [AutomationSettings] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_AutomationSettings] PRIMARY KEY,
    [StaleIssueEnabled] INTEGER NOT NULL DEFAULT 1,
    [StaleIssueThresholdHours] INTEGER NOT NULL DEFAULT 3,
    [UpdatedAtUtc] TEXT NOT NULL
);
