-- AP-281：Agent 心跳 / 工作状态上报记录（每次心跳上报落一条，保存 Agent 状态信息历史）。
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

CREATE INDEX [IX_AgentHeartbeats_AgentId_ReportedAtUtc] ON [automation].[AgentHeartbeats] ([AgentId], [ReportedAtUtc]);

CREATE INDEX [IX_AgentHeartbeats_ReportedAtUtc] ON [automation].[AgentHeartbeats] ([ReportedAtUtc]);
