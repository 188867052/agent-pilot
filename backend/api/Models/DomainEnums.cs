namespace AgentPilot.Api.Models;

/// <summary>
/// 业务枚举。成员名与数据库 TEXT 值、前端 JSON 值完全一致，
/// 实体通过 EF HasConversion&lt;string&gt;() 持久化，API 通过全局 JsonStringEnumConverter 输出。
/// </summary>

/// <summary>问题类型。</summary>
public enum IssueType
{
    Task,
    Bug,
    Story,
    Epic,
    SubTask
}

/// <summary>优先级，数组顺序即优先级从低到高。</summary>
public enum IssuePriority
{
    Lowest,
    Low,
    Medium,
    High,
    Highest
}

/// <summary>看板列所属的状态类别，用于仪表盘统计与“完成”判定。</summary>
public enum ColumnCategory
{
    Draft,
    Todo,
    InProgress,
    PendingReview,
    Closed
}

/// <summary>
/// 状态类别扩展。工作流：草稿(Draft) → 待办(Todo) → 进行中(InProgress) →
/// 待验收(PendingReview，Agent 已 build 完成) → 关闭(Closed，验收通过)。
/// 待验收与关闭都算“完成”，保持既有统计口径稳定。
/// </summary>
public static class ColumnCategoryExtensions
{
    public static bool IsDone(this ColumnCategory category) =>
        category is ColumnCategory.PendingReview or ColumnCategory.Closed;
}

/// <summary>迭代状态。</summary>
public enum SprintState
{
    Future,
    Active,
    Completed
}

/// <summary>项目成员角色，数值越大权限越高。</summary>
public enum ProjectRole
{
    Viewer = 0,
    Member = 1,
    Admin = 2
}

/// <summary>迁移脚本执行状态。</summary>
public enum MigrationStatus
{
    Applied,
    Failed
}

/// <summary>迁移脚本类型（按所在目录分类）。</summary>
public enum MigrationScriptType
{
    Init,
    Seed,
    Once,
    /// <summary>声明式 schema 同步自动生成的 DDL（新增列/索引增删）。</summary>
    Schema
}
