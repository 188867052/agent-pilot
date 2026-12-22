using JiraLite.Api.Data;
using JiraLite.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Tests;

/// <summary>
/// 数据修复必须像其它种子一样幂等，并通过真实的迁移启动路径生效。
/// 线上不能靠手工改库，修复逻辑要固化在 Seeds 里随部署执行。
/// </summary>
public sealed class DataFixSeedTests
{
    [Fact]
    public async Task CommentAuthorSeed_MovesChenCommentsToAgent_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            context.Users.Add(new User
            {
                Email = "agent@sso.com",
                DisplayName = "Agent",
                PasswordHash = "unused",
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            });
            var chenId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
            var comment = await context.Comments.FirstAsync();
            comment.AuthorId = chenId;
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await MigrationRunner.ApplyAsync(connectionContext.Database.GetDbConnection(), database.MigrationsPath);

        await using (var verify = database.CreateContext())
        {
            var agentId = await TestSeed.UserIdAsync(verify, "agent@sso.com");
            var chenId = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
            Assert.False(await verify.Comments.AnyAsync(comment => comment.AuthorId == chenId));
            Assert.True(await verify.Comments.AnyAsync(comment => comment.AuthorId == agentId));

            // 再跑一次：幂等，不应产生额外变化。
            await MigrationRunner.ApplyAsync(verify.Database.GetDbConnection(), database.MigrationsPath);
            Assert.False(await verify.Comments.AnyAsync(comment => comment.AuthorId == chenId));
        }
    }

    [Fact]
    public async Task SsoMemberSeed_RemovesNonAdminSsoMembers_KeepsAdminAndLocalUsers()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            var demo = new User
            {
                Email = "demo@sso.com",
                DisplayName = "演示用户",
                PasswordHash = "unused",
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            };
            context.Users.Add(demo);
            await context.SaveChangesAsync();

            foreach (var projectId in await context.Projects.Select(project => project.Id).ToListAsync())
                context.ProjectMembers.Add(new ProjectMember
                {
                    ProjectId = projectId,
                    UserId = demo.Id,
                    Role = ProjectRole.Member,
                    JoinedAtUtc = DateTime.UtcNow
                });
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await MigrationRunner.ApplyAsync(connectionContext.Database.GetDbConnection(), database.MigrationsPath);

        await using var verify = database.CreateContext();
        Assert.False(await verify.ProjectMembers.AnyAsync(member => member.User!.Email == "demo@sso.com"));
        var chenId = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
        Assert.True(await verify.ProjectMembers.AnyAsync(member => member.UserId == chenId && member.Role == ProjectRole.Admin));
    }
}
