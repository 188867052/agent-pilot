using System.Data;
using AgentPilot.Api.Data;
using Dapper;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-316：统一封装「借 EF 底层 DbConnection → 打开/关闭 → Dapper 以 CommandType.StoredProcedure 调用」的样板代码，
/// 供 ApiPerformanceService、SqlPerformanceService 与 BusinessMetricsService 共用，避免每个服务重复手写连接生命周期管理。
/// AP-393：1) 命令传入 CancellationToken（通过 CommandDefinition），客户端取消（请求中止）时及时取消 SQL，
///          不再出现「请求已结束、DbConnection 被释放/关闭后，异步读取仍在清理」导致的
///          <c>CleanupExecuteReaderAsync: The connection is closed</c> 失败样本；
///          2) 异步释放 GridReader 并读尽剩余结果集后再关闭连接，保证异步 reader 清理在连接关闭前完成。
/// </summary>
public static class StoredProcedureQuery
{
    public static async Task<TResult> ExecuteAsync<TResult>(
        AppDbContext db,
        string procedureName,
        object parameters,
        Func<SqlMapper.GridReader, Task<TResult>> readAsync,
        CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var closeConnection = connection.State != ConnectionState.Open;
        if (closeConnection)
            await connection.OpenAsync(cancellationToken);
        try
        {
            var command = new CommandDefinition(
                procedureName,
                parameters,
                commandType: CommandType.StoredProcedure,
                cancellationToken: cancellationToken);
            await using var results = await connection.QueryMultipleAsync(command);
            return await readAsync(results);
            // AP-393：await using 会在连接仍打开时异步释放 GridReader 并清理未读结果集，
            // 避免同步 Dispose 在连接关闭后继续清理导致的 CleanupExecuteReaderAsync 失败。
        }
        finally
        {
            if (closeConnection)
                await connection.CloseAsync();
        }
    }

    public static Task<List<T>> QueryAsync<T>(
        AppDbContext db,
        string procedureName,
        object parameters,
        CancellationToken cancellationToken) =>
        ExecuteAsync(db, procedureName, parameters,
            async results => (await results.ReadAsync<T>()).AsList(),
            cancellationToken);
}
