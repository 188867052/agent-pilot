-- AP-384：每个项目角色的默认提示词（Agent 未配置专属提示词时自动继承）。
CREATE TABLE [automation].[AgentRolePrompts] (
    [Role] NVARCHAR(40) NOT NULL CONSTRAINT [PK_AgentRolePrompts] PRIMARY KEY,
    [Prompt] NVARCHAR(MAX) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL
);
