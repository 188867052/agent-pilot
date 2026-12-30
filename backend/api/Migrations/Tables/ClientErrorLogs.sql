-- AP-306：前端客户端错误上报表（未捕获异常 / Promise 拒绝 / 接口失败，带 correlationId、路由与 UA）。
CREATE TABLE [system].[ClientErrorLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_ClientErrorLogs] PRIMARY KEY,
    [Source] NVARCHAR(32) NOT NULL,
    [Message] NVARCHAR(500) NOT NULL,
    [Stack] NVARCHAR(4000) NULL,
    [Route] NVARCHAR(300) NULL,
    [CorrelationId] NVARCHAR(64) NULL,
    [StatusCode] INT NULL,
    [UserAgent] NVARCHAR(500) NULL,
    [UserId] INT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL
);

CREATE INDEX [IX_ClientErrorLogs_CreatedAtUtc] ON [system].[ClientErrorLogs] ([CreatedAtUtc]);
