using System.Data.Common;
using SharedKit.Data;

namespace AgentPilot.Api.Data;

/// <summary>
/// 薄包装：真正的迁移逻辑在公共组件库 <c>SharedKit.Data.MigrationRunner</c>。
/// 这里只把本项目原有的参数（releaseRef、自带 SchemaSynchronizer）转成 MigrationOptions，
/// 调用点与测试无需改动。
/// </summary>
public static class MigrationRunner
{
    public static Task ApplyAsync(
        DbConnection connection,
        string migrationsRoot,
        string? releaseRef = null,
        CancellationToken cancellationToken = default)
        => SharedKit.Data.MigrationRunner.ApplyAsync(
            connection,
            migrationsRoot,
            new MigrationOptions
            {
                ReleaseRef = releaseRef,
                SchemaSync = SchemaSynchronizer.SynchronizeAsync,
            },
            cancellationToken);
}
