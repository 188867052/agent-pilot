-- AP-219：Release 发布日志（包大小、开始时间、结束时间、项目名称）。
IF OBJECT_ID(N'[release].[ReleaseLogs]', N'U') IS NULL
CREATE TABLE [release].[ReleaseLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_ReleaseLogs] PRIMARY KEY,
    [ProjectName] NVARCHAR(120) NOT NULL,
    [ReleaseId] NVARCHAR(64) NULL,
    [PackageSizeBytes] BIGINT NOT NULL DEFAULT (0),
    [StartedAtUtc] DATETIME2(7) NOT NULL,
    [FinishedAtUtc] DATETIME2(7) NOT NULL,
    -- AP-254：网站不可用时间（毫秒，发布重启服务到健康检查通过的实测停机时长；历史记录为 NULL）。
    [UnavailableMs] BIGINT NULL,
    -- AP-266：发布环境（如「生产环境」）与对应的 release 工单编号（可空，供发布记录跳转 release ticket）。
    [Environment] NVARCHAR(64) NULL,
    [ReleaseTicketKey] NVARCHAR(64) NULL,
    [ReportedByUserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[release].[ReleaseLogs]') AND name = N'IX_ReleaseLogs_StartedAtUtc')
CREATE INDEX [IX_ReleaseLogs_StartedAtUtc] ON [release].[ReleaseLogs] ([StartedAtUtc]);
