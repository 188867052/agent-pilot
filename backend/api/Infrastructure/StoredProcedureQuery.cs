using System.Data;
using AgentPilot.Api.Data;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-316：统一封装「以 CommandType.StoredProcedure 调用存储过程并读取多结果集」的样板代码，
/// 供 ApiPerformanceService、SqlPerformanceService 与 BusinessMetricsService 共用，避免每个服务重复手写连接生命周期管理。
/// AP-393：1) 命令传入 CancellationToken（通过 CommandDefinition），客户端取消（请求中止）时及时取消 SQL；
///          2) 异步释放 GridReader 并读尽剩余结果集后再关闭连接，保证异步 reader 清理在连接关闭前完成；
///          3) AP-393 返工（线上复核不通过：仍出现 CleanupExecuteReaderAsync「The connection is closed.」）：
///             调用方改为传入「连接串」（服务构造时由 <see cref="AppDbContext"/> 解析一次并持有），
///             本方法每次新建独立 <see cref="SqlConnection"/> 并独占其打开/关闭/释放，**不再借用请求作用域
///             <see cref="AppDbContext"/> 的底层 DbConnection**。
///             原因：性能控制器用 <see cref="SingleFlight{TKey, TValue}"/> 让工厂任务脱离首个请求继续执行
///             （<c>factory(CancellationToken.None)</c>），请求返回后 DI 作用域释放并 Dispose DbContext 会关闭其连接，
///             而后台的异步 reader 清理（EndExecuteReaderAsync）仍在收尾 → 抛 InvalidOperationException。
///             连接归属改为本方法后，读取生命周期与请求作用域完全脱钩。
/// </summary>
public static class StoredProcedureQuery
{
    public static async Task<TResult> ExecuteAsync<TResult>(
        string connectionString,
        string procedureName,
        object parameters,
        Func<SqlMapper.GridReader, Task<TResult>> readAsync,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        ArgumentException.ThrowIfNullOrWhiteSpace(procedureName);
        ArgumentNullException.ThrowIfNull(parameters);
        ArgumentNullException.ThrowIfNull(readAsync);

        await using var connection = new SqlConnection(connectionString);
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
            // await using 会在连接仍打开时异步释放 GridReader 并清理未读结果集，
            // 避免同步 Dispose 在连接关闭后继续清理导致的 CleanupExecuteReaderAsync 失败。
        }
        finally
        {
            await connection.CloseAsync();
        }
    }

    public static Task<List<T>> QueryAsync<T>(
        string connectionString,
        string procedureName,
        object parameters,
        CancellationToken cancellationToken) =>
        ExecuteAsync(connectionString, procedureName, parameters,
            async results => (await results.ReadAsync<T>()).AsList(),
            cancellationToken);

    /// <summary>从上下文解析连接串（仅在上下文仍存活时调用：服务构造期）。</summary>
    public static string ResolveConnectionString(AppDbContext db)
    {
        ArgumentNullException.ThrowIfNull(db);
        var connectionString = db.Database.GetConnectionString();
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("AppDbContext 未配置连接串，无法创建存储过程调用连接。");
        return connectionString;
    }
}
