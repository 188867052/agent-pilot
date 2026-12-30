using System.Data;
using AgentPilot.Api.Data;
using Dapper;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-316：统一封装「借 EF 底层 DbConnection → 打开/关闭 → Dapper 以 CommandType.StoredProcedure 调用」的样板代码，
/// 供 ApiPerformanceService 与 BusinessMetricsService 共用，避免每个服务重复手写连接生命周期管理。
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
            using var results = await connection.QueryMultipleAsync(
                procedureName,
                parameters,
                commandType: CommandType.StoredProcedure);
            return await readAsync(results);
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
