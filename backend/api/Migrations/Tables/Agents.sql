-- AP-211：Agent 管理（Agent 状态、当前处理工单/任务、处理开始时间与最后心跳）。
-- AP-364：AgentType 收敛为项目角色（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent），存量旧类型归一见 once\NormalizeAgentProjectRoles_AP364_once.sql。
-- AP-384：DisplayName / Prompt / SourceAgentId 直接写入 CREATE TABLE（存量库由 SchemaSynchronizer 自动补列）。
CREATE TABLE [automation].[Agents] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Agents] PRIMARY KEY,
    [Name] NVARCHAR(120) NOT NULL,
    [AgentType] NVARCHAR(40) NOT NULL,
    [DisplayName] NVARCHAR(120) NULL,
    [Prompt] NVARCHAR(MAX) NULL,
    [SourceAgentId] BIGINT NULL,
    [Status] NVARCHAR(20) NOT NULL,
    [CurrentIssueKey] NVARCHAR(32) NULL,
    [CurrentTask] NVARCHAR(500) NULL,
    [WorkStartedAtUtc] DATETIME2(7) NULL,
    [LastHeartbeatAtUtc] DATETIME2(7) NOT NULL,
    [RegisteredByUserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL
);

CREATE UNIQUE INDEX [IX_Agents_Name] ON [automation].[Agents] ([Name]);

CREATE INDEX [IX_Agents_Status] ON [automation].[Agents] ([Status]);
