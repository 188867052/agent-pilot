-- AP-270：按功能模块划分 schema；把既有 dbo 业务表无损迁移到对应 schema，
-- 并在 dbo 建立同名同义词，兼容历史 once/seeds 脚本与外部工具对无 schema 表名的引用。
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'auth') EXEC('CREATE SCHEMA [auth]');
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'projects') EXEC('CREATE SCHEMA [projects]');
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'issues') EXEC('CREATE SCHEMA [issues]');
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'automation') EXEC('CREATE SCHEMA [automation]');
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'release') EXEC('CREATE SCHEMA [release]');
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'system') EXEC('CREATE SCHEMA [system]');

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Users' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [auth] TRANSFER [dbo].[Users];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Projects' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [projects] TRANSFER [dbo].[Projects];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ProjectMembers' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [projects] TRANSFER [dbo].[ProjectMembers];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'BoardColumns' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [projects] TRANSFER [dbo].[BoardColumns];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Sprints' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [projects] TRANSFER [dbo].[Sprints];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Issues' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [issues] TRANSFER [dbo].[Issues];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Comments' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [issues] TRANSFER [dbo].[Comments];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Attachments' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [issues] TRANSFER [dbo].[Attachments];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'IssueHistories' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [issues] TRANSFER [dbo].[IssueHistories];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'IssueLinks' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [issues] TRANSFER [dbo].[IssueLinks];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AutomationSettings' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [automation] TRANSFER [dbo].[AutomationSettings];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AutomationRunLogs' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [automation] TRANSFER [dbo].[AutomationRunLogs];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AgentActivityLogs' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [automation] TRANSFER [dbo].[AgentActivityLogs];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Agents' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [automation] TRANSFER [dbo].[Agents];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AgentCommands' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [automation] TRANSFER [dbo].[AgentCommands];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ReleaseLogs' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [release] TRANSFER [dbo].[ReleaseLogs];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ApiLogs' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [system] TRANSFER [dbo].[ApiLogs];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SystemVariables' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [system] TRANSFER [dbo].[SystemVariables];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'SystemMetricSamples' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [system] TRANSFER [dbo].[SystemMetricSamples];
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'UiSettings' AND schema_id = SCHEMA_ID('dbo'))
    ALTER SCHEMA [system] TRANSFER [dbo].[UiSettings];

IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Users' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Users] FOR [auth].[Users];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Projects' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Projects] FOR [projects].[Projects];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'ProjectMembers' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[ProjectMembers] FOR [projects].[ProjectMembers];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'BoardColumns' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[BoardColumns] FOR [projects].[BoardColumns];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Sprints' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Sprints] FOR [projects].[Sprints];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Issues' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Issues] FOR [issues].[Issues];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Comments' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Comments] FOR [issues].[Comments];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Attachments' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Attachments] FOR [issues].[Attachments];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'IssueHistories' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[IssueHistories] FOR [issues].[IssueHistories];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'IssueLinks' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[IssueLinks] FOR [issues].[IssueLinks];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'AutomationSettings' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[AutomationSettings] FOR [automation].[AutomationSettings];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'AutomationRunLogs' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[AutomationRunLogs] FOR [automation].[AutomationRunLogs];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'AgentActivityLogs' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[AgentActivityLogs] FOR [automation].[AgentActivityLogs];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'Agents' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[Agents] FOR [automation].[Agents];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'AgentCommands' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[AgentCommands] FOR [automation].[AgentCommands];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'ReleaseLogs' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[ReleaseLogs] FOR [release].[ReleaseLogs];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'ApiLogs' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[ApiLogs] FOR [system].[ApiLogs];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'SystemVariables' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[SystemVariables] FOR [system].[SystemVariables];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'SystemMetricSamples' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[SystemMetricSamples] FOR [system].[SystemMetricSamples];
IF NOT EXISTS (SELECT 1 FROM sys.objects WHERE name = 'UiSettings' AND schema_id = SCHEMA_ID('dbo'))
    CREATE SYNONYM [dbo].[UiSettings] FOR [system].[UiSettings];
