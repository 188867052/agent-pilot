-- AP-211：Agent 指令（页面下发开始工作 / 结束工作 / 发送指令，Agent 拉取并确认）。
IF OBJECT_ID(N'[automation].[AgentCommands]', N'U') IS NULL
CREATE TABLE [automation].[AgentCommands] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_AgentCommands] PRIMARY KEY,
    [AgentName] NVARCHAR(120) NOT NULL,
    [CommandType] NVARCHAR(20) NOT NULL,
    [Message] NVARCHAR(1000) NULL,
    [Status] NVARCHAR(20) NOT NULL,
    [CreatedByUserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [ConsumedAtUtc] DATETIME2(7) NULL,
    [CompletedAtUtc] DATETIME2(7) NULL,
    [Result] NVARCHAR(1000) NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentCommands]') AND name = N'IX_AgentCommands_AgentName_Status')
CREATE INDEX [IX_AgentCommands_AgentName_Status] ON [automation].[AgentCommands] ([AgentName], [Status]);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentCommands]') AND name = N'IX_AgentCommands_CreatedAtUtc')
CREATE INDEX [IX_AgentCommands_CreatedAtUtc] ON [automation].[AgentCommands] ([CreatedAtUtc]);
