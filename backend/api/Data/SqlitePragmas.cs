using System.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Data;

public static class SqlitePragmas
{
    /// <summary>
    /// 启动时把数据库切到 WAL（写进库文件头，之后所有连接都生效），并打印实际模式便于部署时确认。
    /// busy_timeout / synchronous 由 SqliteConnectionPragmaInterceptor 在连接级设置。
    /// </summary>
    public static async Task<string?> EnableWalAsync(AppDbContext db, CancellationToken cancellationToken = default)
    {
        var connection = db.Database.GetDbConnection();
        var closeAfter = connection.State != ConnectionState.Open;
        if (closeAfter)
            await db.Database.OpenConnectionAsync(cancellationToken);

        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "PRAGMA journal_mode=WAL;";
            return Convert.ToString(await command.ExecuteScalarAsync(cancellationToken));
        }
        finally
        {
            if (closeAfter)
                await db.Database.CloseConnectionAsync();
        }
    }
}

