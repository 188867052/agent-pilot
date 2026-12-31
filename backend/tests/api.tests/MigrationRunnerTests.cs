using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class MigrationRunnerTests
{
    [Fact]
    public async Task ApplyAsync_CreatesSchemaAndSeedsDemoWorkspace()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        Assert.Equal(5, await context.Users.CountAsync());
        // DemoWorkspace 的 DEMO/OPS 加上 ExtraProjects 的 QUANT/SSO/JIRA/WORKSPACE。
        Assert.Equal(6, await context.Projects.CountAsync());
        Assert.Equal(24, await context.Issues.CountAsync(issue => issue.Project!.Key == "DEMO"));
        Assert.Equal(5, await context.Issues.CountAsync(issue => issue.Project!.Key == "OPS"));

        var demo = await context.Projects.Include(project => project.Columns).SingleAsync(project => project.Key == "DEMO");
        Assert.Equal(
            ["Draft", "Todo", "In Progress", "In Review", "Waiting Reply", "Pending Release", "Testing", "Pending Verification", "Closed"],
            demo.Columns.OrderBy(column => column.SortOrder).Select(column => column.Name));

        Assert.Single(await context.Sprints.Where(sprint => sprint.Project!.Key == "DEMO" && sprint.State == SprintState.Active).ToListAsync());
        Assert.True(await context.Comments.AnyAsync());
        Assert.True(await context.Attachments.AnyAsync());
    }

    [Fact]
    public async Task ApplyAsync_IsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);
        await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);

        Assert.Equal(5, await context.Users.CountAsync());
        Assert.Equal(29, await context.Issues.CountAsync());
        Assert.Equal(7, await context.Comments.CountAsync());
    }

    [Fact]
    public async Task SeededPasswordHash_MatchesDocumentedPassword()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var admin = await context.Users.SingleAsync(user => user.Email == "admin@jira.local");
        var hasher = new PasswordHasher<User>();

        Assert.True(hasher.VerifyHashedPassword(admin, admin.PasswordHash, "Passw0rd!"));
        Assert.False(hasher.VerifyHashedPassword(admin, admin.PasswordHash, "wrong-password"));
    }

    [Fact]
    public async Task ApplyAsync_RejectsModifiedOnceScript()
    {
        await using var database = await TestDatabase.CreateAsync();
        var migrations = database.CopyMigrations();
        var onceDirectory = Path.Combine(migrations, "once");
        var scriptPath = Path.Combine(onceDirectory, "First_once.sql");
        await File.WriteAllTextAsync(scriptPath, "CREATE TABLE [OnceProbe] ([Id] INT NOT NULL CONSTRAINT [PK_OnceProbe] PRIMARY KEY);");
        await File.AppendAllTextAsync(Path.Combine(onceDirectory, "_Order.txt"), $"{Environment.NewLine}First_once.sql");

        await using (var context = database.CreateContext())
        {
            await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), migrations);
            var tables = await context.Database
                .SqlQueryRaw<string>("SELECT [name] AS [Value] FROM sys.tables WHERE [type] = 'U'")
                .ToListAsync();
            Assert.Contains("OnceProbe", tables);
        }

        await File.AppendAllTextAsync(scriptPath, $"{Environment.NewLine}-- changed after execution");
        await using (var context = database.CreateContext())
        {
            var exception = await Assert.ThrowsAsync<InvalidOperationException>(
                () => DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), migrations));
            Assert.Contains("has changed after execution", exception.Message);
        }
    }

    [Fact]
    public async Task ApplyAsync_RecordsEveryScriptInMigrationLog()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var names = await context.Database
            .SqlQueryRaw<string>("SELECT [Name] AS [Value] FROM [__MigrationLogs] WHERE [ScriptType] = 'Init'")
            .ToListAsync();

        Assert.Contains("Tables/Issues.sql", names);
        Assert.Contains("Tables/Attachments.sql", names);
        Assert.Contains("Tables/__Schemas.sql", names);
    }

    /// <summary>
    /// AP-192 / AP-341 回归：线上老库的 ApiLogs 没有 MCP 列。Tables 保持纯 CREATE，
    /// 存量库由 once 兼容脚本补列，避免重复建表或启动崩溃循环。
    /// </summary>
    [Fact]
    public async Task ApplyAsync_UpgradesLegacyApiLogsWithoutMcpColumns()
    {
        await using var database = await TestDatabase.CreateAsync();

        // 模拟老库：删掉两个 MCP 列（索引已不建在新增列上，因此可删）。
        await using (var setupContext = database.CreateContext())
        {
            await setupContext.Database.ExecuteSqlRawAsync("ALTER TABLE [system].[ApiLogs] DROP COLUMN [McpTool];");
            await setupContext.Database.ExecuteSqlRawAsync("ALTER TABLE [system].[ApiLogs] DROP COLUMN [McpMethod];");
            await setupContext.Database.ExecuteSqlRawAsync(
                "INSERT INTO [ApiLogs] ([RequestedAtUtc],[RequestedAtUnixMs],[Method],[Path],[StatusCode],[DurationMs],[Succeeded]) "
                + "VALUES ('2026-01-01T00:00:00Z',1,'GET','/api/x',200,1,1);");
            // 模拟尚未执行过 AP-341 兼容补列脚本的老库。
            await setupContext.Database.ExecuteSqlRawAsync(
                "DELETE FROM [__MigrationLogs] WHERE [ScriptType] = 'Once' AND [Name] = 'once/UpgradeApiLogsLegacyColumns_once.sql';");
        }

        // 重启路径：必须成功，并自动补齐缺失列。
        await using (var context = database.CreateContext())
        {
            await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);
        }

        await using var verified = database.CreateContext();
        var columns = await verified.Database
            .SqlQueryRaw<string>("SELECT [name] AS [Value] FROM sys.columns WHERE [object_id] = OBJECT_ID(N'[system].[ApiLogs]')")
            .ToListAsync();
        Assert.Contains("McpMethod", columns);
        Assert.Contains("McpTool", columns);
        Assert.Equal(1, await verified.ApiLogs.CountAsync());
    }

    /// <summary>
    /// AP-270 回归：业务表按功能模块拆分到独立 schema，dbo 仅保留迁移框架元数据表与兼容同义词。
    /// </summary>
    [Fact]
    public async Task ApplyAsync_SplitsTablesIntoModuleSchemasWithDboSynonyms()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        Assert.Equal(1, await context.Database
            .SqlQueryRaw<int>("SELECT COUNT(*) AS [Value] FROM sys.tables WHERE schema_id = SCHEMA_ID('dbo')")
            .SingleAsync());
        // AP-296：automation 新增 WorkBuddySendJobs（8→9）；system 新增 ApiLogPayloads、SystemAlerts（4→6）。
        // AP-348：automation 新增 AgentCommentReads（9→10）；AP-363：新增 Testing 状态不影响表数量。
        // AP-364：AgentType 收敛为项目角色无表结构变更（不改表数量 / 同义词）。
        foreach (var (schema, count) in new (string, int)[]
        {
            ("auth", 1), ("projects", 4), ("issues", 5), ("automation", 10), ("release", 1), ("system", 8)
        })
        {
            Assert.Equal(count, await context.Database
                .SqlQueryRaw<int>("SELECT COUNT(*) AS [Value] FROM sys.tables WHERE schema_id = SCHEMA_ID(@schema)",
                    new Microsoft.Data.SqlClient.SqlParameter("@schema", schema))
                .SingleAsync());
        }
        // AP-306：system 新增 ClientErrorLogs（6→7）；ClientErrorLogs 为新增表，不建 dbo 兼容同义词（仍 20 个）。
        Assert.Equal(20, await context.Database
            .SqlQueryRaw<int>("SELECT COUNT(*) AS [Value] FROM sys.synonyms WHERE schema_id = SCHEMA_ID('dbo')")
            .SingleAsync());

        // 历史无 schema 表名仍可通过 dbo 同义词读写，且数据与 EF 查询一致。
        Assert.Equal(5, await context.Users.CountAsync());
        Assert.Equal(29, await context.Issues.CountAsync());
        Assert.Equal(29, await context.Database.SqlQueryRaw<int>("SELECT COUNT(*) AS [Value] FROM [Issues]").SingleAsync());
    }

    /// <summary>
    /// AP-358 回归：迁移目录里的每个 .sql 都必须在同目录 _Order.txt 登记（执行器按登记顺序执行，
    /// 未登记脚本只能按文件名追加，依赖顺序无法保证）；DATA 修复退役占位 DataFixDescription_seed.sql 按 JIRA-46 不登记。
    /// </summary>
    [Fact]
    public void OrderFiles_CoverEveryMigrationScript()
    {
        var migrations = TestDatabase.ResolveMigrationsPath();

        var tablesDirectory = Path.Combine(migrations, "Tables");
        var tablesOrder = ReadOrder(Path.Combine(tablesDirectory, "_Order.txt"));
        Assert.Equal(tablesOrder.Count, tablesOrder.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        foreach (var script in Directory.GetFiles(tablesDirectory, "*.sql").Select(Path.GetFileName))
            Assert.Contains(script, tablesOrder);

        var onceDirectory = Path.Combine(migrations, "once");
        var onceOrder = ReadOrder(Path.Combine(onceDirectory, "_Order.txt"));
        Assert.Equal(onceOrder.Count, onceOrder.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        foreach (var script in Directory.GetFiles(onceDirectory, "*.sql").Select(Path.GetFileName))
        {
            // JIRA-46：批量精简描述的修复脚本已退役为占位，按 DataFixSeedTests 断言不得登记。
            if (string.Equals(script, "DataFixDescription_seed.sql", StringComparison.OrdinalIgnoreCase)) continue;
            Assert.Contains(script, onceOrder);
        }
    }

    /// <summary>
    /// AP-360 回归：once 归一脚本把存量双写 Dependency（(A,B)+(B,A) 各一行）折成单向单行 ——
    /// 保留 Id 较小的一行（依赖方→被依赖方），删除反向重复行；Related 与单行依赖不受影响，重复执行幂等。
    /// </summary>
    [Fact]
    public async Task NormalizeDependencyLinks_AP360_CollapsesSymmetricDependencyPairs()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var demo2 = await TestSeed.IssueIdAsync(context, "DEMO", 2);
        var demo3 = await TestSeed.IssueIdAsync(context, "DEMO", 3);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);
        var now = DateTime.UtcNow;

        // 存量双写依赖：DEMO-1 依赖 DEMO-2（先写 A→B 再写 B→A）；另有单行依赖 DEMO-2 → OPS-1 与一对 Related 不应受影响。
        context.IssueLinks.AddRange(
            new IssueLink { IssueId = demo1, RelatedIssueId = demo2, LinkType = "Dependency", CreatedById = userId, CreatedAtUtc = now },
            new IssueLink { IssueId = demo2, RelatedIssueId = demo1, LinkType = "Dependency", CreatedById = userId, CreatedAtUtc = now },
            new IssueLink { IssueId = demo2, RelatedIssueId = ops1, LinkType = "Dependency", CreatedById = userId, CreatedAtUtc = now },
            new IssueLink { IssueId = demo3, RelatedIssueId = ops1, LinkType = "Related", CreatedById = userId, CreatedAtUtc = now },
            new IssueLink { IssueId = ops1, RelatedIssueId = demo3, LinkType = "Related", CreatedById = userId, CreatedAtUtc = now });
        await context.SaveChangesAsync();

        var script = await File.ReadAllTextAsync(
            Path.Combine(database.MigrationsRoot, "once", "NormalizeDependencyLinks_AP360_once.sql"));
        await context.Database.ExecuteSqlRawAsync(script);
        // 幂等：重复执行不再删行。
        await context.Database.ExecuteSqlRawAsync(script);

        var links = await context.IssueLinks.AsNoTracking()
            .OrderBy(link => link.Id)
            .Select(link => new { link.IssueId, link.RelatedIssueId, link.LinkType })
            .ToListAsync();
        Assert.Equal(4, links.Count);
        var dependency = Assert.Single(links, link => link.LinkType == "Dependency" && link.IssueId == demo1);
        Assert.Equal(demo2, dependency.RelatedIssueId);
        Assert.DoesNotContain(links, link => link.LinkType == "Dependency" && link.IssueId == demo2 && link.RelatedIssueId == demo1);
        // 单行依赖（DEMO-2 → OPS-1）保留。
        Assert.Contains(links, link => link.LinkType == "Dependency" && link.IssueId == demo2 && link.RelatedIssueId == ops1);
        // Related 对称双写不受影响。
        Assert.Equal(2, links.Count(link => link.LinkType == "Related"));
    }

    private static List<string> ReadOrder(string path) =>
        File.ReadAllLines(path)
            .Select(line => line.Trim())
            .Where(line => line.Length > 0 && !line.StartsWith('#'))
            .ToList();
}
