using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-374：平台管理员判定与鉴权。
/// 平台管理员由 <see cref="Models.User.IsPlatformAdmin" /> 标记（内置管理员账号由迁移脚本
/// SeedPlatformAdmin_AP374_once.sql 置位），用于收口系统级全局写操作：
/// purge-offline、ui-settings 全局键、DELETE /api/logs、alerts ack / ack-all、
/// 以及 AP-388 的 Agent 配置写口（role-prompts / configs 的新增、修改、复制与其 MCP 写工具）。
/// 非平台管理员调用这些接口一律返回 403。
/// </summary>
public sealed class PlatformAdminService(AppDbContext db)
{
    public const string ForbiddenMessage = "仅平台管理员可执行此操作。";

    public async Task<bool> IsPlatformAdminAsync(int userId, CancellationToken cancellationToken = default)
        => await db.Users.AsNoTracking()
            .AnyAsync(user => user.Id == userId && user.IsPlatformAdmin, cancellationToken);

    /// <summary>要求当前用户是平台管理员，否则抛出 403 <see cref="DomainException" />。</summary>
    public async Task RequirePlatformAdminAsync(int userId, CancellationToken cancellationToken = default)
    {
        if (!await IsPlatformAdminAsync(userId, cancellationToken))
            throw new DomainException(ForbiddenMessage, StatusCodes.Status403Forbidden);
    }
}
