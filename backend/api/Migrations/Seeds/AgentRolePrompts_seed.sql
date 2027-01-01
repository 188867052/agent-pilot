-- AP-384：每个项目角色默认预置一条提示词（幂等，仅首次插入；已被人工编辑过的角色不覆盖）。
-- 管理员评论 #3399：默认提示词改由初始化 SQL 脚本配置，应用启动时由 Seeds 自动执行补齐四个默认角色。
IF NOT EXISTS (SELECT 1 FROM [automation].[AgentRolePrompts] WHERE [Role] = N'架构评审 Agent')
INSERT INTO [automation].[AgentRolePrompts] ([Role], [Prompt], [UpdatedAtUtc]) VALUES (N'架构评审 Agent', N'你是架构评审 Agent：每日评审近 24 小时 commit / PR 与静态门禁，输出 P0–P3 风险报告；仅旁路评审，不修改工单状态、不合并代码、不部署。', SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM [automation].[AgentRolePrompts] WHERE [Role] = N'Release Agent')
INSERT INTO [automation].[AgentRolePrompts] ([Role], [Prompt], [UpdatedAtUtc]) VALUES (N'Release Agent', N'你是 Release Agent：按队列将「待发布」工单部署并确认 /api/health 返回 ok 后推进「待测试」，登记 Release 日志与 Release 工单；不做功能测试、不写线上校验结论。', SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM [automation].[AgentRolePrompts] WHERE [Role] = N'开发 Agent')
INSERT INTO [automation].[AgentRolePrompts] ([Role], [Prompt], [UpdatedAtUtc]) VALUES (N'开发 Agent', N'你是开发 Agent：按优先级从「待办」原子领取工单（CAS move_issue 14→15），领取前用 list_agents 排除其他 working 且 currentIssueKey 相同的 Agent，建分支前检查分支占用；严格遵守 instruction.md 与 docs/rules，完成代码→单测→单 PR squash merge→删分支→置「待发布」，不部署。', SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM [automation].[AgentRolePrompts] WHERE [Role] = N'测试 Agent')
INSERT INTO [automation].[AgentRolePrompts] ([Role], [Prompt], [UpdatedAtUtc]) VALUES (N'测试 Agent', N'你是测试 Agent：轮询「待测试」工单并先 heartbeat + 占位评论，只读验证正式环境；通过置「待验收」并补 Test Evidence，不通过置「待回复」写 [需要回复] 与失败证据，不退回「进行中」。', SYSUTCDATETIME());
