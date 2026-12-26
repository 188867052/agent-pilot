-- AP-211：Agent 管理（Agent 状态、当前处理工单/任务、处理开始时间与最后心跳）。
IF OBJECT_ID(N'[dbo].[Agents]', N'U') IS NULL
CREATE TABLE [dbo].[Agents] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Agents] PRIMARY KEY,
    [Name] NVARCHAR(120) NOT NULL,
    [AgentType] NVARCHAR(40) NOT NULL,
    [Status] NVARCHAR(20) NOT NULL,
    [CurrentIssueKey] NVARCHAR(32) NULL,
    [CurrentTask] NVARCHAR(500) NULL,
    [WorkStartedAtUtc] DATETIME2(7) NULL,
    [LastHeartbeatAtUtc] DATETIME2(7) NOT NULL,
    [RegisteredByUserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[Agents]') AND name = N'IX_Agents_Name')
CREATE UNIQUE INDEX [IX_Agents_Name] ON [dbo].[Agents] ([Name]);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[Agents]') AND name = N'IX_Agents_Status')
CREATE INDEX [IX_Agents_Status] ON [dbo].[Agents] ([Status]);
