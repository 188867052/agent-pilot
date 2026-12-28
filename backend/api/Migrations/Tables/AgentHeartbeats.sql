-- AP-281：Agent 心跳 / 工作状态上报记录（每次心跳上报落一条，保存 Agent 状态信息历史）。
IF OBJECT_ID(N'[automation].[AgentHeartbeats]', N'U') IS NULL
CREATE TABLE [automation].[AgentHeartbeats] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_AgentHeartbeats] PRIMARY KEY,
    [AgentId] BIGINT NOT NULL,
    [AgentName] NVARCHAR(120) NOT NULL,
    [Status] NVARCHAR(20) NOT NULL,
    [CurrentIssueKey] NVARCHAR(32) NULL,
    [CurrentTask] NVARCHAR(500) NULL,
    [WorkStartedAtUtc] DATETIME2(7) NULL,
    [ReportedAtUtc] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentHeartbeats]') AND name = N'IX_AgentHeartbeats_AgentId_ReportedAtUtc')
CREATE INDEX [IX_AgentHeartbeats_AgentId_ReportedAtUtc] ON [automation].[AgentHeartbeats] ([AgentId], [ReportedAtUtc]);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentHeartbeats]') AND name = N'IX_AgentHeartbeats_ReportedAtUtc')
CREATE INDEX [IX_AgentHeartbeats_ReportedAtUtc] ON [automation].[AgentHeartbeats] ([ReportedAtUtc]);
