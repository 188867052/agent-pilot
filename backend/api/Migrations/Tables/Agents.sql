-- AP-211：Agent 管理（Agent 状态、当前处理工单/任务、处理开始时间与最后心跳）。
-- AP-364：AgentType 收敛为项目角色（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent），存量旧类型归一见 once\NormalizeAgentProjectRoles_AP364_once.sql。
-- AP-384：显式补列（表脚本先于 once 执行，新增列必须在此幂等补齐）。
CREATE TABLE [automation].[Agents] (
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

IF COL_LENGTH(N'[automation].[Agents]', N'DisplayName') IS NULL
    ALTER TABLE [automation].[Agents] ADD [DisplayName] NVARCHAR(120) NULL;
IF COL_LENGTH(N'[automation].[Agents]', N'Prompt') IS NULL
    ALTER TABLE [automation].[Agents] ADD [Prompt] NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'[automation].[Agents]', N'SourceAgentId') IS NULL
    ALTER TABLE [automation].[Agents] ADD [SourceAgentId] BIGINT NULL;

CREATE UNIQUE INDEX [IX_Agents_Name] ON [automation].[Agents] ([Name]);

CREATE INDEX [IX_Agents_Status] ON [automation].[Agents] ([Status]);
