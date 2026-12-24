using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace AgentPilot.Api.Data;

/// <summary>
/// SQLite 的 busy_timeout / synchronous 是连接级设置，不写进连接串。
/// 每个由 EF 打开（含连接池取出的）连接都执行一次，避免并发写入时立刻抛 SQLITE_BUSY。
/// journal_mode=WAL 是库级持久设置，只在启动时执行一次，见 SqlitePragmas.EnableWalAsync。
/// </summary>
public sealed class SqliteConnectionPragmaInterceptor : DbConnectionInterceptor
{
    private const string PragmaSql = "PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;";

    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
        => Apply(connection);

    public override async Task ConnectionOpenedAsync(
        DbConnection connection,
        ConnectionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = PragmaSql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static void Apply(DbConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = PragmaSql;
        command.ExecuteNonQuery();
    }
}

