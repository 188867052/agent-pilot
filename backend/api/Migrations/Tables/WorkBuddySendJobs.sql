-- AP-296：WorkBuddy 任务下发异步作业表（POST /api/workbuddy/send 立即返回 jobId，后台执行并回写结果）。
IF OBJECT_ID(N'[automation].[WorkBuddySendJobs]', N'U') IS NULL
CREATE TABLE [automation].[WorkBuddySendJobs] (
    [Id] BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_WorkBuddySendJobs] PRIMARY KEY,
    [AgentName] NVARCHAR(120) NOT NULL,
    [Content] NVARCHAR(1000) NOT NULL,
    [RedirectUri] NVARCHAR(500) NOT NULL,
    [Status] NVARCHAR(20) NOT NULL DEFAULT (N'Pending'),
    [Mode] NVARCHAR(20) NULL,
    [MessageId] NVARCHAR(200) NULL,
    [RequestId] NVARCHAR(200) NULL,
    [Result] NVARCHAR(MAX) NULL,
    [Error] NVARCHAR(1000) NULL,
    [CommandId] BIGINT NULL,
    [Queued] BIT NOT NULL DEFAULT (0),
    [CreatedByUserId] INT NOT NULL,
    [Attempts] INT NOT NULL DEFAULT (0),
    [CreatedAtUtc] DATETIME2(7) NOT NULL DEFAULT (SYSUTCDATETIME()),
    [StartedAtUtc] DATETIME2(7) NULL,
    [FinishedAtUtc] DATETIME2(7) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[WorkBuddySendJobs]') AND name = N'IX_WorkBuddySendJobs_Status')
CREATE INDEX [IX_WorkBuddySendJobs_Status] ON [automation].[WorkBuddySendJobs] ([Status], [Id]);
