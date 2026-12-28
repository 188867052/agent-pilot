-- 本机任务桥接：frp 直连失败时进入数据库队列，由本机 worker 轮询领取执行并回写结果。
IF OBJECT_ID(N'[automation].[LocalTasks]', N'U') IS NULL
CREATE TABLE [automation].[LocalTasks] (
    [Id] BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_LocalTasks] PRIMARY KEY,
    [Instruction] NVARCHAR(MAX) NOT NULL,
    [Status] NVARCHAR(20) NOT NULL DEFAULT (N'Pending'),
    [Result] NVARCHAR(MAX) NULL,
    [Error] NVARCHAR(1000) NULL,
    [CreatedByUserId] INT NULL,
    [AgentCommandId] BIGINT NULL,
    [Attempts] INT NOT NULL DEFAULT (0),
    [CreatedAtUtc] DATETIME2(7) NOT NULL DEFAULT (SYSUTCDATETIME()),
    [ClaimedAtUtc] DATETIME2(7) NULL,
    [FinishedAtUtc] DATETIME2(7) NULL
);
