using System.Data.Common;
using SharedKit.Data;

namespace AgentPilot.Api.Data;

/// <summary>
/// Agent Pilot 的迁移参数预设。迁移运行器本体（含 AP-341 存量库纯 CREATE 脚本改写）已统一到共享组件库
/// <c>SharedKit.Data.MigrationRunner</c>：原项目内的 MigrationRunner 包装已删除，这里只保留本项目参数
/// （Release:Ref 批次号；开启 RewriteExistingObjects 后，存量库上已存在的 CREATE TABLE / INDEX 由共享运行器改写为
/// SELECT 1;，同文件的基础数据 INSERT 等语句照常执行，仓库脚本保持纯 CREATE；
/// AP-347 接入 SchemaSync 回调，以 Tables 声明为准幂等补齐模块 schema 存量表的缺失列）。
/// </summary>
public static class DatabaseMigrations
{
    public static MigrationOptions CreateOptions(string? releaseRef = null) => new()
    {
        ReleaseRef = releaseRef,
        RewriteExistingObjects = true,
        SchemaSync = SchemaSynchronizer.SynchronizeAsync,
    };

    public static Task ApplyAsync(
        DbConnection connection,
        string migrationsRoot,
        string? releaseRef = null,
        CancellationToken cancellationToken = default)
        => SharedKit.Data.MigrationRunner.ApplyAsync(connection, migrationsRoot, CreateOptions(releaseRef), cancellationToken);
}
