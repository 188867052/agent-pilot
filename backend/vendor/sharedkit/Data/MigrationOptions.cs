using System.Data.Common;

namespace SharedKit.Data;

/// <summary>
/// 迁移日志 ScriptType 词表。常量值与各业务项目原枚举（MigrationScriptType.ToString()）逐字一致，
/// 保证切换引用后 __MigrationLogs 写入的字符串不变、后台发布页等读取方无需改动。
/// </summary>
public static class MigrationScriptType
{
    public const string Init = "Init";
    public const string Seed = "Seed";
    public const string Once = "Once";
    public const string Schema = "Schema";
    public const string Legacy = "Legacy";
}

/// <summary>迁移日志 Status 词表，取值同样与各项目原枚举逐字一致。</summary>
public static class MigrationStatus
{
    public const string Applied = "Applied";
    public const string Failed = "Failed";
    public const string Legacy = "Legacy";
}

/// <summary>批次号生成模式。</summary>
public enum MigrationBatchIdMode
{
    /// <summary>优先使用部署注入的 git ref，非法/缺失时回退 nogit- 前缀随机串。</summary>
    GitRef = 0,
    /// <summary>始终生成 12 位随机串（ledger 原行为）。</summary>
    Random = 1,
}

/// <summary>
/// 各宿主项目原有行为差异的开关。默认值对应 agent-pilot / quant-hub / workspace 共同形态。
/// </summary>
public sealed record MigrationOptions
{
    /// <summary>部署时注入的 git ref（configuration["Release:Ref"]）。</summary>
    public string? ReleaseRef { get; init; }

    /// <summary>批次号模式。</summary>
    public MigrationBatchIdMode BatchId { get; init; } = MigrationBatchIdMode.GitRef;

    /// <summary>旧脚本日志表名（如 QdcDataScriptLog / WorkspaceScriptLog）；为空则跳过旧日志导入。</summary>
    public string? LegacyLogTable { get; init; }

    /// <summary>
    /// schema 对齐回调（各项目自带 SchemaSynchronizer.SynchronizeAsync 的方法组可直接赋值）；
    /// 为空则跳过对齐阶段。writeLog 参数签名：(connection, batchId, scriptType, name, message, ct)。
    /// </summary>
    public Func<
        DbConnection,
        string,
        Func<DbConnection, string, string, string, string, CancellationToken, Task>,
        string,
        CancellationToken,
        Task>? SchemaSync { get; init; }
}
