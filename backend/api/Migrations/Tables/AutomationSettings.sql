-- AP-164：服务管理：唯一的定时任务（超时未更新 In Progress 自动回退）配置，单行表 Id=1。
IF OBJECT_ID(N'[automation].[AutomationSettings]', N'U') IS NULL
CREATE TABLE [automation].[AutomationSettings] (
    [Id] INT NOT NULL CONSTRAINT [PK_AutomationSettings] PRIMARY KEY,
    [StaleIssueEnabled] BIT NOT NULL DEFAULT (1),
    [StaleIssueThresholdHours] INT NOT NULL DEFAULT (3),
    [UpdatedAtUtc] DATETIME2(7) NOT NULL
);
