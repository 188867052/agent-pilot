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

    [Fact]
    public async Task MergeQqUserSeed_MovesAllReferencesToAdmin_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            var qq = new User
            {
                Email = "542153354@qq.com",
                DisplayName = "542153354@qq.com",
                PasswordHash = "unused",
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            };
            var admin = new User
            {
                Email = "admin@sso.com",
                DisplayName = "admin@sso.com",
                PasswordHash = "unused",
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            };
            context.Users.AddRange(qq, admin);
            await context.SaveChangesAsync();

            var chenId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
            var comment = await context.Comments.FirstAsync();
            comment.AuthorId = qq.Id;
            var issue = await context.Issues.FirstAsync();
            issue.ReporterId = qq.Id;
            issue.AssigneeId = qq.Id;
            var project = await context.Projects.FirstAsync();
            project.LeadUserId = qq.Id;
            var projectId = project.Id;
            var projectIds = await context.Projects.Select(item => item.Id).ToListAsync();
            foreach (var id in projectIds)
            {
                context.ProjectMembers.Add(new ProjectMember { ProjectId = id, UserId = qq.Id, Role = ProjectRole.Admin, JoinedAtUtc = DateTime.UtcNow });
                context.ProjectMembers.Add(new ProjectMember { ProjectId = id, UserId = admin.Id, Role = ProjectRole.Admin, JoinedAtUtc = DateTime.UtcNow });
            }
            await context.SaveChangesAsync();
            _ = chenId;
            _ = projectId;
        }

        await using (var connectionContext = database.CreateContext())
            await MigrationRunner.ApplyAsync(connectionContext.Database.GetDbConnection(), database.MigrationsPath);

        await using var verify = database.CreateContext();
        var qqId = await TestSeed.UserIdAsync(verify, "542153354@qq.com");
        var adminId = await TestSeed.UserIdAsync(verify, "admin@sso.com");
        Assert.False(await verify.Comments.AnyAsync(item => item.AuthorId == qqId));
        Assert.False(await verify.Issues.AnyAsync(item => item.ReporterId == qqId || item.AssigneeId == qqId));
        Assert.False(await verify.Projects.AnyAsync(item => item.LeadUserId == qqId));
        Assert.False(await verify.ProjectMembers.AnyAsync(item => item.UserId == qqId));
        Assert.True(await verify.Comments.AnyAsync(item => item.AuthorId == adminId));
        Assert.True(await verify.Issues.AnyAsync(item => item.ReporterId == adminId));
        Assert.True(await verify.Projects.AnyAsync(item => item.LeadUserId == adminId));

        await MigrationRunner.ApplyAsync(verify.Database.GetDbConnection(), database.MigrationsPath);
        Assert.False(await verify.Comments.AnyAsync(item => item.AuthorId == qqId));
    }

    [Fact]
    public async Task AdminDisplayNameSeed_UsesFriendlyNames_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            var admin = await context.Users.FirstOrDefaultAsync(u => u.Email == "admin@sso.com");
            if (admin is null)
            {
                admin = new User { Email = "admin@sso.com", DisplayName = "admin@sso.com", PasswordHash = "unused", AvatarColor = "#2563eb", CreatedAtUtc = DateTime.UtcNow };
                context.Users.Add(admin);
            }
            var agent = await context.Users.FirstOrDefaultAsync(u => u.Email == "agent@sso.com");
            if (agent is null)
            {
                agent = new User { Email = "agent@sso.com", DisplayName = "agent@sso.com", PasswordHash = "unused", AvatarColor = "#2563eb", CreatedAtUtc = DateTime.UtcNow };
                context.Users.Add(agent);
            }
            // 模拟线上状态：显示名仍是邮箱。
            admin.DisplayName = "admin@sso.com";
            agent.DisplayName = "agent@sso.com";
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await MigrationRunner.ApplyAsync(connectionContext.Database.GetDbConnection(), database.MigrationsPath);

        await using var verify = database.CreateContext();
        Assert.Equal("Admin", (await verify.Users.AsNoTracking().SingleAsync(u => u.Email == "admin@sso.com")).DisplayName);
        Assert.Equal("Agent", (await verify.Users.AsNoTracking().SingleAsync(u => u.Email == "agent@sso.com")).DisplayName);

        // 重复执行迁移：seed 幂等，显示名不再变化。
        await MigrationRunner.ApplyAsync(verify.Database.GetDbConnection(), database.MigrationsPath);
        Assert.Equal("Admin", (await verify.Users.AsNoTracking().SingleAsync(u => u.Email == "admin@sso.com")).DisplayName);
    }

    [Fact]
    public async Task TitlePrefixSeed_StripsKeyPrefix_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        int issueId;
        string keyPrefix;
        await using (var context = database.CreateContext())
        {
            var issue = await context.Issues.Include(i => i.Project).FirstAsync();
            keyPrefix = $"{issue.Project!.Key}-{issue.Number} ";
            // 模拟线上 DATAFIX 后的状态：标题带 KEY-NUMBER 前缀。
            issue.Title = $"{keyPrefix}原始标题不带前缀";
            await context.SaveChangesAsync();
            issueId = issue.Id;
        }

        await using (var connectionContext = database.CreateContext())
            await MigrationRunner.ApplyAsync(connectionContext.Database.GetDbConnection(), database.MigrationsPath);

        await using var verify = database.CreateContext();
        var title = (await verify.Issues.AsNoTracking().SingleAsync(i => i.Id == issueId)).Title;
        Assert.Equal("原始标题不带前缀", title);
        Assert.False(title.StartsWith(keyPrefix));

        // 原本就是纯标题的不受影响；重复执行也不再变化。
        await MigrationRunner.ApplyAsync(verify.Database.GetDbConnection(), database.MigrationsPath);
        Assert.Equal("原始标题不带前缀", (await verify.Issues.AsNoTracking().SingleAsync(i => i.Id == issueId)).Title);
    }
}

