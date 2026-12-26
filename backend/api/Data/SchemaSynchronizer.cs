using System.Data.Common;

namespace AgentPilot.Api.Data;

/// <summary>
/// AP-251：声明式 schema 对齐的实现已统一到公共组件库 <c>SharedKit.Data.SchemaSynchronizer</c>。
/// 本类只做一层适配：本项目的表脚本统一写成 <c>[dbo].[表名]</c>，而 SharedKit 1.1.0 的解析只识别
/// <c>[表名]</c> 形式，因此先把脚本复制到临时目录并去掉 <c>[dbo].</c> 限定（仅用于解析，不改仓库脚本、
/// 不改变任何 DDL 语义——共享实现自身就在 dbo 架构下比对列与索引）。
/// </summary>
public static class SchemaSynchronizer
{
    public static async Task<int> SynchronizeAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        var normalizedDirectory = CopyWithoutDboQualifier(tablesDirectory);
        try
        {
            return await SharedKit.Data.SchemaSynchronizer.SynchronizeAsync(
                connection, normalizedDirectory, writeLog, batchId, cancellationToken);
        }
        finally
        {
            try { Directory.Delete(normalizedDirectory, recursive: true); }
            catch (IOException) { /* 临时目录清理失败不影响启动 */ }
        }
    }

    private static string CopyWithoutDboQualifier(string tablesDirectory)
    {
        var target = Path.Combine(Path.GetTempPath(), "agent-pilot-schema", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(target);
        foreach (var file in Directory.GetFiles(tablesDirectory, "*.sql"))
        {
            var sql = File.ReadAllText(file).Replace("[dbo].", string.Empty, StringComparison.OrdinalIgnoreCase);
            File.WriteAllText(Path.Combine(target, Path.GetFileName(file)), sql);
        }
        return target;
    }
}
