using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// 数据修复必须像其它种子一样幂等，并通过真实的迁移启动路径生效。
/// 线上不能靠手工改库，修复逻辑要固化在 once 脚本里随部署执行。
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
            await database.ApplyRepairSeedAsync("DataFixCommentAuthor_seed.sql");

        await using (var verify = database.CreateContext())
        {
            var agentId = await TestSeed.UserIdAsync(verify, "agent@sso.com");
            var chenId = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
            Assert.False(await verify.Comments.AnyAsync(comment => comment.AuthorId == chenId));
            Assert.True(await verify.Comments.AnyAsync(comment => comment.AuthorId == agentId));

            // 再跑一次：幂等，不应产生额外变化。
            await database.ApplyRepairSeedAsync("DataFixCommentAuthor_seed.sql");
            Assert.False(await verify.Comments.AnyAsync(comment => comment.AuthorId == chenId));
        }
    }

    [Fact]
    public async Task ReporterSeed_MovesChenReportersToAgent_AndIsIdempotent()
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
            foreach (var issue in await context.Issues.ToListAsync()) issue.ReporterId = chenId;
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixReporterAgent_seed.sql");

        await using (var verify = database.CreateContext())
        {
            var agentId = await TestSeed.UserIdAsync(verify, "agent@sso.com");
            var chenId = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
            Assert.False(await verify.Issues.AnyAsync(issue => issue.ReporterId == chenId));
            Assert.True(await verify.Issues.AllAsync(issue => issue.ReporterId == agentId));

            await database.ApplyRepairSeedAsync("DataFixReporterAgent_seed.sql");
            Assert.False(await verify.Issues.AnyAsync(issue => issue.ReporterId == chenId));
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
            await database.ApplyRepairSeedAsync("DataFixSsoMemberSeed.sql");

        await using var verify = database.CreateContext();
        Assert.False(await verify.ProjectMembers.AnyAsync(member => member.User!.Email == "demo@sso.com"));
        var chenId = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
        Assert.True(await verify.ProjectMembers.AnyAsync(member => member.UserId == chenId && member.Role == ProjectRole.Admin));
    }

    [Fact]
    public async Task OnlySsoMembersSeed_KeepsAgentAndAdmin_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            foreach (var email in new[] { "admin@sso.com", "agent@sso.com" })
            {
                var user = new User
                {
                    Email = email, DisplayName = email.Split('@')[0], PasswordHash = "unused",
                    AvatarColor = "#2563eb", CreatedAtUtc = DateTime.UtcNow
                };
                context.Users.Add(user);
                await context.SaveChangesAsync();
                foreach (var projectId in await context.Projects.Select(project => project.Id).ToListAsync())
                    context.ProjectMembers.Add(new ProjectMember
                    {
                        ProjectId = projectId, UserId = user.Id, Role = ProjectRole.Admin,
                        JoinedAtUtc = DateTime.UtcNow
                    });
            }
            await context.SaveChangesAsync();

            var chenId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
            foreach (var projectId in await context.Projects.Select(project => project.Id).ToListAsync())
            {
                if (await context.ProjectMembers.AnyAsync(member => member.ProjectId == projectId && member.UserId == chenId))
                    continue;
                context.ProjectMembers.Add(new ProjectMember
                {
                    ProjectId = projectId, UserId = chenId, Role = ProjectRole.Admin,
                    JoinedAtUtc = DateTime.UtcNow
                });
            }
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixOnlySsoProjectMembers_seed.sql");

        await using (var verify = database.CreateContext())
        {
            var allowed = new[] { "admin@sso.com", "agent@sso.com" };
            Assert.True(await verify.ProjectMembers.AllAsync(member => allowed.Contains(member.User!.Email)));
            Assert.True(await verify.ProjectMembers.AnyAsync(member => member.User!.Email == "agent@sso.com"));

            await database.ApplyRepairSeedAsync("DataFixOnlySsoProjectMembers_seed.sql");
            Assert.True(await verify.ProjectMembers.AllAsync(member => allowed.Contains(member.User!.Email)));
        }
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
            await database.ApplyRepairSeedAsync("DataFixMergeQqUser_seed.sql");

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

        await database.ApplyRepairSeedAsync("DataFixMergeQqUser_seed.sql");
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
            await database.ApplyRepairSeedAsync("DataFixAdminDisplayName_seed.sql");

        await using var verify = database.CreateContext();
        Assert.Equal("Admin", (await verify.Users.AsNoTracking().SingleAsync(u => u.Email == "admin@sso.com")).DisplayName);
        Assert.Equal("Agent", (await verify.Users.AsNoTracking().SingleAsync(u => u.Email == "agent@sso.com")).DisplayName);

        // 重复执行迁移：seed 幂等，显示名不再变化。
        await database.ApplyRepairSeedAsync("DataFixAdminDisplayName_seed.sql");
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
            await database.ApplyRepairSeedAsync("DataFixTitlePrefix_seed.sql");

        await using var verify = database.CreateContext();
        var title = (await verify.Issues.AsNoTracking().SingleAsync(i => i.Id == issueId)).Title;
        Assert.Equal("原始标题不带前缀", title);
        Assert.False(title.StartsWith(keyPrefix));

        // 原本就是纯标题的不受影响；重复执行也不再变化。
        await database.ApplyRepairSeedAsync("DataFixTitlePrefix_seed.sql");
        Assert.Equal("原始标题不带前缀", (await verify.Issues.AsNoTracking().SingleAsync(i => i.Id == issueId)).Title);
    }

    [Fact]
    public async Task Jira21CommentSeed_MovesChenCommentToAgent_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        int commentId;
        await using (var context = database.CreateContext())
        {
            var agent = await context.Users.FirstOrDefaultAsync(u => u.Email == "agent@sso.com");
            if (agent is null)
            {
                agent = new User { Email = "agent@sso.com", DisplayName = "Agent", PasswordHash = "unused", AvatarColor = "#2563eb", CreatedAtUtc = DateTime.UtcNow };
                context.Users.Add(agent);
            }
            // 模拟 JIRA-21：把首个 issue 移到 JIRA 项目下、编号为 21，
            // 并把一条评论挂到陈晓名下。
            var jiraId = await TestSeed.ProjectIdAsync(context, "AP");
            // 该历史 once 脚本按旧 Key='JIRA' 命中，模拟当时数据。
            context.Projects.Single(p => p.Id == jiraId).Key = "JIRA";
            var issue = await context.Issues.FirstAsync();
            issue.ProjectId = jiraId;
            issue.Number = 21;
            var chenAuthorId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
            var comment = new Comment { IssueId = issue.Id, AuthorId = chenAuthorId, Body = "三行收尾 comment", CreatedAtUtc = DateTime.UtcNow };
            context.Comments.Add(comment);
            await context.SaveChangesAsync();
            commentId = comment.Id;
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixJira21CommentAuthor_seed.sql");

        await using var verify = database.CreateContext();
        var agentId = await TestSeed.UserIdAsync(verify, "agent@sso.com");
        var chenIdVerify = await TestSeed.UserIdAsync(verify, TestSeed.AdminEmail);
        var moved = await verify.Comments.AsNoTracking().SingleAsync(c => c.Id == commentId);
        Assert.Equal(agentId, moved.AuthorId);
        Assert.False(await verify.Comments.AsNoTracking().AnyAsync(c => c.IssueId == moved.IssueId && c.AuthorId == chenIdVerify));

        // 重复执行：幂等，评论仍是 Agent。
        await database.ApplyRepairSeedAsync("DataFixJira21CommentAuthor_seed.sql");
        Assert.Equal(agentId, (await verify.Comments.AsNoTracking().SingleAsync(c => c.Id == commentId)).AuthorId);
    }

    [Fact]
    public async Task ProjectMembersSeed_KeepsOnlyAdmins_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            var leo = new User { Email = "member@example.com", DisplayName = "普通成员", PasswordHash = "unused", AvatarColor = "#2563eb", CreatedAtUtc = DateTime.UtcNow };
            context.Users.Add(leo);
            await context.SaveChangesAsync();
            foreach (var id in await context.Projects.Select(p => p.Id).ToListAsync())
                context.ProjectMembers.Add(new ProjectMember { ProjectId = id, UserId = leo.Id, Role = ProjectRole.Member, JoinedAtUtc = DateTime.UtcNow });
            await context.SaveChangesAsync();
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixProjectMembers_seed.sql");

        await using var verify = database.CreateContext();
        Assert.False(await verify.ProjectMembers.AnyAsync(m => m.Role == ProjectRole.Member));
        Assert.True(await verify.ProjectMembers.AnyAsync(m => m.Role == ProjectRole.Admin));

        await database.ApplyRepairSeedAsync("DataFixProjectMembers_seed.sql");
        Assert.False(await verify.ProjectMembers.AnyAsync(m => m.Role == ProjectRole.Member));
    }

    [Fact]
    public async Task ProjectNameSeed_RenamesJiraProject_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        int projectId;
        string description;
        await using (var context = database.CreateContext())
        {
            // 模拟改名脚本执行前的旧 Key（基线已包含 ChangeProjectKeyToAP_once.sql）。
            var jira = await context.Projects.SingleAsync(p => p.Key == "AP");
            jira.Key = "JIRA";
            jira.Name = "Jira";
            description = jira.Description ?? "https://github.com/188867052/jira";
            jira.Description = description;
            await context.SaveChangesAsync();
            projectId = jira.Id;
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixProjectNameAgentPilot_seed.sql");

        await using (var verify = database.CreateContext())
        {
            var jira = await verify.Projects.AsNoTracking().SingleAsync(p => p.Id == projectId);
            Assert.Equal("Agent Pilot", jira.Name);
            Assert.Equal("JIRA", jira.Key);
            Assert.Equal(description, jira.Description);

            // 重复执行：幂等，不再产生变化。
            await database.ApplyRepairSeedAsync("DataFixProjectNameAgentPilot_seed.sql");
            Assert.Equal("Agent Pilot", (await verify.Projects.AsNoTracking().SingleAsync(p => p.Id == projectId)).Name);

            // 人工改名后再次执行启动 seed：不覆盖用户自定义名称。
            var editable = await verify.Projects.SingleAsync(p => p.Id == projectId);
            editable.Name = "人工自定义名称";
            await verify.SaveChangesAsync();
        }

        await database.ApplyRepairSeedAsync("DataFixProjectNameAgentPilot_seed.sql");
        await using (var check = database.CreateContext())
            Assert.Equal("人工自定义名称", (await check.Projects.AsNoTracking().SingleAsync(p => p.Id == projectId)).Name);
    }

    [Fact]
    public async Task Jira58And57OnceScripts_RenameCloseColumn_AndSeedActiveSprint_Idempotently()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var context = database.CreateContext())
        {
            var jira = await context.Projects.SingleAsync(p => p.Key == "AP");
            // 模拟线上旧列名 Close（干净基线已包含改名脚本，因此这里先改回旧名）。
            var closeColumn = await context.BoardColumns.SingleAsync(c => c.ProjectId == jira.Id && c.Name == "Closed");
            closeColumn.Name = "Close";
            await context.SaveChangesAsync();
        }

        await database.ApplyRepairSeedAsync("RenameCloseColumnToClosed_once.sql");
        await database.ApplyRepairSeedAsync("SeedJiraActiveSprint_once.sql");

        await using (var verify = database.CreateContext())
        {
            var jira = await verify.Projects.SingleAsync(p => p.Key == "AP");
            Assert.False(await verify.BoardColumns.AnyAsync(c => c.Name == "Close"));
            Assert.True(await verify.BoardColumns.AnyAsync(c => c.ProjectId == jira.Id && c.Name == "Closed" && c.Category == ColumnCategory.Closed));
            Assert.True(await verify.Sprints.AnyAsync(s => s.ProjectId == jira.Id && s.State == SprintState.Active));

            // 重复执行：幂等，不会重复创建迭代或改列名。
            var sprintCount = await verify.Sprints.CountAsync(s => s.ProjectId == jira.Id);
            await database.ApplyRepairSeedAsync("RenameCloseColumnToClosed_once.sql");
            await database.ApplyRepairSeedAsync("SeedJiraActiveSprint_once.sql");
            Assert.Equal(sprintCount, await verify.Sprints.CountAsync(s => s.ProjectId == jira.Id));
        }
    }

    [Fact]
    public async Task DescriptionSeed_IsRetired_NeverOverwritesDescription()
    {
        // JIRA-46：批量精简描述的 DataFixDescription_seed.sql 已停用，不允许恢复覆盖用户描述。
        await using var database = await TestDatabase.CreateAsync();
        var order = await File.ReadAllTextAsync(Path.Combine(database.MigrationsPath, "once", "_Order.txt"));
        Assert.DoesNotContain("DataFixDescription_seed.sql", order);

        var script = await File.ReadAllTextAsync(Path.Combine(database.MigrationsPath, "once", "DataFixDescription_seed.sql"));
        var statements = string.Join("\n", script.Split('\n').Where(line => !line.TrimStart().StartsWith("--")));
        Assert.DoesNotContain("UPDATE", statements, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("INSERT", statements, StringComparison.OrdinalIgnoreCase);

        const string userDescription = "变更时间：2026-12-21\n范围：前端\n内容：改造列表页并补充验证结果。";
        int issueId;
        await using (var context = database.CreateContext())
        {
            var issue = await context.Issues.FirstAsync();
            issue.Description = userDescription;
            await context.SaveChangesAsync();
            issueId = issue.Id;
        }

        await using (var connectionContext = database.CreateContext())
            await database.ApplyRepairSeedAsync("DataFixDescription_seed.sql");

        await using var verify = database.CreateContext();
        Assert.Equal(userDescription, (await verify.Issues.AsNoTracking().SingleAsync(i => i.Id == issueId)).Description);
    }
}
