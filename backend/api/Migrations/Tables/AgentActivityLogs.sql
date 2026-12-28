-- AP-220：Agent 处理日志（项目名称、Agent 名称、处理时间、开始/结束时间、关联工单与处理说明）。
IF OBJECT_ID(N'[automation].[AgentActivityLogs]', N'U') IS NULL
CREATE TABLE [automation].[AgentActivityLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_AgentActivityLogs] PRIMARY KEY,
    [ProjectName] NVARCHAR(120) NOT NULL,
    [AgentName] NVARCHAR(120) NOT NULL,
    [IssueKey] NVARCHAR(32) NULL,
    [ProcessedAtUtc] DATETIME2(7) NOT NULL,
    [StartedAtUtc] DATETIME2(7) NOT NULL,
    [FinishedAtUtc] DATETIME2(7) NOT NULL,
    [Summary] NVARCHAR(1000) NULL,
    [ReportedByUserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentActivityLogs]') AND name = N'IX_AgentActivityLogs_ProcessedAtUtc')
CREATE INDEX [IX_AgentActivityLogs_ProcessedAtUtc] ON [automation].[AgentActivityLogs] ([ProcessedAtUtc]);
