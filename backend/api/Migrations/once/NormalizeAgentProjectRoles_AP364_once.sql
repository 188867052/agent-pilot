-- AP-364：存量 Agent 的 AgentType 由运行端类型（WorkBuddy / General / AI / AI Agent / 千问Go / Cloud 等）
-- 归一为项目角色（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent），仅订正数据（不新增字段 / 索引）。
-- 映射：ReleaseAgent → Release Agent；架构评审相关 → 架构评审 Agent；测试相关 → 测试 Agent；
--       其余（WorkBuddy / General / AI / AI Agent / 千问Go / Cloud 等）→ 开发 Agent。
UPDATE [automation].[Agents]
SET [AgentType] = CASE
        WHEN LOWER(LTRIM(RTRIM([AgentType]))) IN (N'releaseagent', N'release', N'release agent') THEN N'Release Agent'
        WHEN [AgentType] LIKE N'%架构评审%' OR LOWER([AgentType]) IN (N'architecturereview', N'review', N'reviewer') THEN N'架构评审 Agent'
        WHEN [AgentType] LIKE N'%测试%' OR LOWER([AgentType]) IN (N'test', N'tester', N'testing', N'qa') THEN N'测试 Agent'
        ELSE N'开发 Agent'
    END,
    [UpdatedAtUtc] = SYSUTCDATETIME()
WHERE [AgentType] NOT IN (N'架构评审 Agent', N'Release Agent', N'开发 Agent', N'测试 Agent');
