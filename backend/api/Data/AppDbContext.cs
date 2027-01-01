using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Data;

/// <summary>
/// 表结构与索引的唯一来源是 <c>Migrations/Tables/*.sql</c>；
/// 这里的配置只负责键、类型转换与关系，不创建数据库结构。
/// </summary>
public sealed class AppDbContext(DbContextOptions<AppDbContext> options, IAppCache? cache = null) : DbContext(options)
{
    /// <summary>AP-224：保存成功后按受影响项目递增缓存版本号，保证读缓存写后立即失效。</summary>
    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        var impacts = CollectCacheImpacts();
        var result = await base.SaveChangesAsync(cancellationToken);
        if (result > 0 && cache is not null) await ApplyCacheImpactsAsync(impacts);
        return result;
    }

    private sealed class CacheImpacts
    {
        public HashSet<int> ProjectIds { get; } = [];
        public HashSet<int> IssueIds { get; } = [];
        public bool Projects { get; set; }
        public bool SystemVariables { get; set; }
        public bool Logs { get; set; }
    }

    private CacheImpacts CollectCacheImpacts()
    {
        var impacts = new CacheImpacts();
        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted)) continue;
            switch (entry.Entity)
            {
                case SystemVariable:
                    impacts.SystemVariables = true;
                    break;
                case Project project:
                    impacts.Projects = true;
                    if (project.Id > 0) impacts.ProjectIds.Add(project.Id);
                    break;
                case ProjectMember member:
                    impacts.Projects = true;
                    impacts.ProjectIds.Add(member.ProjectId);
                    break;
                case BoardColumn column:
                    impacts.Projects = true;
                    impacts.ProjectIds.Add(column.ProjectId);
                    break;
                case Sprint sprint:
                    impacts.Projects = true;
                    impacts.ProjectIds.Add(sprint.ProjectId);
                    break;
                case Issue issue:
                    impacts.Projects = true;
                    impacts.ProjectIds.Add(issue.ProjectId);
                    break;
                // AP-224 返工：评论、附件、相关工单、变更历史都会改变 issue 详情/评论/相关/历史读缓存。
                case Comment comment:
                    impacts.IssueIds.Add(comment.IssueId);
                    break;
                case Attachment attachment:
                    impacts.IssueIds.Add(attachment.IssueId);
                    break;
                case IssueHistory history:
                    impacts.IssueIds.Add(history.IssueId);
                    break;
                case IssueLink link:
                    impacts.IssueIds.Add(link.IssueId);
                    impacts.IssueIds.Add(link.RelatedIssueId);
                    break;
                // AP-224 返工：Release 日志与 Agent 处理日志列表读缓存。
                case ReleaseLog:
                case AgentActivityLog:
                    impacts.Logs = true;
                    break;
            }
        }
        return impacts;
    }

    private async Task ApplyCacheImpactsAsync(CacheImpacts impacts)
    {
        var scopes = new List<string>();
        if (impacts.SystemVariables) scopes.Add(CacheScopes.SystemVariables);
        if (impacts.Projects) scopes.Add(CacheScopes.Projects);
        if (impacts.Logs) scopes.Add(CacheScopes.Logs);
        if (impacts.IssueIds.Count > 0)
        {
            var issueIds = impacts.IssueIds.ToList();
            var issueProjectIds = await Issues.AsNoTracking()
                .Where(issue => issueIds.Contains(issue.Id))
                .Select(issue => issue.ProjectId)
                .Distinct()
                .ToListAsync(CancellationToken.None);
            foreach (var projectId in issueProjectIds) impacts.ProjectIds.Add(projectId);
        }
        if (impacts.ProjectIds.Count > 0)
        {
            var ids = impacts.ProjectIds.ToList();
            var keys = await Projects.AsNoTracking()
                .Where(project => ids.Contains(project.Id))
                .Select(project => project.Key)
                .ToListAsync(CancellationToken.None);
            scopes.AddRange(keys.Select(CacheScopes.Project));
        }
        if (scopes.Count > 0) await cache!.BumpScopesAsync(scopes);
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<ProjectMember> ProjectMembers => Set<ProjectMember>();
    public DbSet<BoardColumn> BoardColumns => Set<BoardColumn>();
    public DbSet<Sprint> Sprints => Set<Sprint>();
    public DbSet<Issue> Issues => Set<Issue>();
    public DbSet<Comment> Comments => Set<Comment>();
    public DbSet<AgentCommentRead> AgentCommentReads => Set<AgentCommentRead>();
    public DbSet<Attachment> Attachments => Set<Attachment>();
    public DbSet<IssueHistory> IssueHistories => Set<IssueHistory>();
    public DbSet<IssueLink> IssueLinks => Set<IssueLink>();
    public DbSet<ApiLog> ApiLogs => Set<ApiLog>();
    // AP-296：MCP 请求/响应正文拆表存储。
    public DbSet<ApiLogPayload> ApiLogPayloads => Set<ApiLogPayload>();
    // AP-346：存储过程 / 视图执行样本独立存储，不进入 API 性能页。
    public DbSet<DatabaseObjectExecutionLog> DatabaseObjectExecutionLogs => Set<DatabaseObjectExecutionLog>();
    public DbSet<AutomationSetting> AutomationSettings => Set<AutomationSetting>();
    public DbSet<AutomationRunLog> AutomationRunLogs => Set<AutomationRunLog>();
    public DbSet<ReleaseLog> ReleaseLogs => Set<ReleaseLog>();
    public DbSet<ClientErrorLog> ClientErrorLogs => Set<ClientErrorLog>();
    public DbSet<AgentActivityLog> AgentActivityLogs => Set<AgentActivityLog>();
    public DbSet<Agent> Agents => Set<Agent>();
    public DbSet<AgentCommand> AgentCommands => Set<AgentCommand>();
    public DbSet<AgentHeartbeat> AgentHeartbeats => Set<AgentHeartbeat>();
    public DbSet<AgentRolePrompt> AgentRolePrompts => Set<AgentRolePrompt>();
    // AP-261：WorkBuddy 开放平台对接配置与 OAuth 令牌。
    public DbSet<WorkBuddyIntegration> WorkBuddyIntegrations => Set<WorkBuddyIntegration>();
    public DbSet<LocalTask> LocalTasks => Set<LocalTask>();
    // AP-296：WorkBuddy 任务下发异步作业。
    public DbSet<WorkBuddySendJob> WorkBuddySendJobs => Set<WorkBuddySendJob>();
    // AP-296：系统告警事件。
    public DbSet<SystemAlert> SystemAlerts => Set<SystemAlert>();
    public DbSet<SystemVariable> SystemVariables => Set<SystemVariable>();

    // AP-253：界面展示配置（全局/个人）与系统监控历史采样。
    public DbSet<UiSetting> UiSettings => Set<UiSetting>();
    public DbSet<SystemMetricSample> SystemMetricSamples => Set<SystemMetricSample>();

    // AP-317：只读视图投影（无主键，映射到数据库 VIEW，避免 EF Core 生成多层相关子查询）。
    public DbSet<ProjectIssueStatsRow> ProjectIssueStats => Set<ProjectIssueStatsRow>();
    public DbSet<IssueDashboardFactRow> IssueDashboardFacts => Set<IssueDashboardFactRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // AP-270：业务表按功能模块拆分 schema；dbo 仅保留迁移框架元数据表 __MigrationLogs。
        var moduleSchemas = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["Users"] = "auth",
            ["Projects"] = "projects",
            ["ProjectMembers"] = "projects",
            ["BoardColumns"] = "projects",
            ["Sprints"] = "projects",
            ["Issues"] = "issues",
            ["Comments"] = "issues",
            ["Attachments"] = "issues",
            ["IssueHistories"] = "issues",
            ["IssueLinks"] = "issues",
            ["AutomationSettings"] = "automation",
            ["AutomationRunLogs"] = "automation",
            ["AgentActivityLogs"] = "automation",
            ["Agents"] = "automation",
            ["AgentCommands"] = "automation",
            ["AgentHeartbeats"] = "automation",
            ["AgentRolePrompts"] = "automation",
            ["AgentCommentReads"] = "automation",
            ["ReleaseLogs"] = "release",
            ["ClientErrorLogs"] = "system",
            ["ApiLogs"] = "system",
            ["DatabaseObjectExecutionLogs"] = "system",
            ["SystemVariables"] = "system",
            ["SystemMetricSamples"] = "system",
            ["UiSettings"] = "system",
        };
        foreach (var entityType in modelBuilder.Model.GetEntityTypes())
        {
            var tableName = entityType.GetTableName();
            if (tableName is not null && moduleSchemas.TryGetValue(tableName, out var schema))
                entityType.SetSchema(schema);
        }

        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Email).HasMaxLength(320).IsRequired();
            entity.Property(x => x.DisplayName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.PasswordHash).HasMaxLength(256).IsRequired();
            entity.Property(x => x.AvatarColor).HasMaxLength(16).IsRequired();
            entity.HasIndex(x => x.Email).IsUnique();
        });

        modelBuilder.Entity<Project>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Key).HasMaxLength(10).IsRequired();
            entity.Property(x => x.DocumentationUrl).HasMaxLength(2000);
            entity.Property(x => x.Name).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(1000);
            entity.HasIndex(x => x.Key).IsUnique();
            entity.HasOne(x => x.Lead).WithMany().HasForeignKey(x => x.LeadUserId).OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<ProjectMember>(entity =>
        {
            entity.HasKey(x => new { x.ProjectId, x.UserId });
            entity.Property(x => x.Role).HasMaxLength(16).HasConversion<string>().IsRequired();
            entity.HasIndex(x => x.UserId);
            entity.HasOne(x => x.Project).WithMany(x => x.Members).HasForeignKey(x => x.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.User).WithMany(x => x.Memberships).HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BoardColumn>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(60).IsRequired();
            entity.Property(x => x.Category).HasMaxLength(20).HasConversion<string>().IsRequired();
            entity.HasIndex(x => new { x.ProjectId, x.SortOrder });
            entity.HasOne(x => x.Project).WithMany(x => x.Columns).HasForeignKey(x => x.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Sprint>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Goal).HasMaxLength(500);
            entity.Property(x => x.State).HasMaxLength(20).HasConversion<string>().IsRequired();
            entity.HasIndex(x => new { x.ProjectId, x.State });
            entity.HasOne(x => x.Project).WithMany(x => x.Sprints).HasForeignKey(x => x.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Issue>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Title).HasMaxLength(255).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(8000);
            entity.Property(x => x.Type).HasMaxLength(16).HasConversion<string>().IsRequired();
            entity.Property(x => x.Priority).HasMaxLength(16).HasConversion<string>().IsRequired();
            entity.HasIndex(x => new { x.ProjectId, x.Number }).IsUnique();
            entity.HasIndex(x => new { x.ColumnId, x.Rank });
            entity.HasIndex(x => x.SprintId);
            entity.HasIndex(x => x.AssigneeId);

            entity.HasOne(x => x.Project).WithMany(x => x.Issues).HasForeignKey(x => x.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Column).WithMany(x => x.Issues).HasForeignKey(x => x.ColumnId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Sprint).WithMany(x => x.Issues).HasForeignKey(x => x.SprintId)
                .OnDelete(DeleteBehavior.SetNull);
            entity.HasOne(x => x.Assignee).WithMany().HasForeignKey(x => x.AssigneeId)
                .OnDelete(DeleteBehavior.SetNull);
            entity.HasOne(x => x.Reporter).WithMany().HasForeignKey(x => x.ReporterId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<IssueLink>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.IssueId, x.RelatedIssueId }).IsUnique();
            entity.HasIndex(x => x.RelatedIssueId);
            entity.HasOne(x => x.Issue).WithMany().HasForeignKey(x => x.IssueId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.RelatedIssue).WithMany().HasForeignKey(x => x.RelatedIssueId)
                .OnDelete(DeleteBehavior.NoAction);
            entity.HasOne(x => x.CreatedBy).WithMany().HasForeignKey(x => x.CreatedById)
                .OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<Comment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Body).HasMaxLength(4000).IsRequired();
            entity.HasIndex(x => new { x.IssueId, x.Id });
            entity.HasOne(x => x.Issue).WithMany(x => x.Comments).HasForeignKey(x => x.IssueId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Author).WithMany().HasForeignKey(x => x.AuthorId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasMany(x => x.AgentReads).WithOne(x => x.Comment).HasForeignKey(x => x.CommentId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<AgentCommentRead>(entity =>
        {
            entity.HasKey(x => new { x.CommentId, x.AgentName });
            entity.Property(x => x.AgentName).HasMaxLength(120).IsRequired();
            entity.HasIndex(x => x.AgentName);
        });

        modelBuilder.Entity<Attachment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.FileName).HasMaxLength(255).IsRequired();
            entity.Property(x => x.ContentType).HasMaxLength(120).IsRequired();
            entity.HasIndex(x => new { x.IssueId, x.Id });
            entity.HasOne(x => x.Issue).WithMany(x => x.Attachments).HasForeignKey(x => x.IssueId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Uploader).WithMany().HasForeignKey(x => x.UploaderId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<IssueHistory>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Field).HasMaxLength(64).IsRequired();
            entity.Property(x => x.FieldLabel).HasMaxLength(64).IsRequired();
            entity.Property(x => x.OldValue).HasMaxLength(8000);
            entity.Property(x => x.NewValue).HasMaxLength(8000);
            entity.HasIndex(x => new { x.IssueId, x.Id });
            // AP-167：与变更历史分页排序（IssueId + CreatedAtUtc + Id 倒序）对齐。
            entity.HasIndex(x => new { x.IssueId, x.CreatedAtUtc, x.Id });
            entity.HasOne(x => x.Issue).WithMany(x => x.Histories).HasForeignKey(x => x.IssueId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Actor).WithMany().HasForeignKey(x => x.ActorId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ApiLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Method).HasMaxLength(12).IsRequired();
            entity.Property(x => x.Path).HasMaxLength(500).IsRequired();
            entity.Property(x => x.QueryString).HasMaxLength(1000);
            entity.Property(x => x.RouteTemplate).HasMaxLength(500);
            // AP-192：MCP 调用日志列（仅 /api/mcp 有值）。
            entity.Property(x => x.McpMethod).HasMaxLength(50);
            entity.Property(x => x.McpTool).HasMaxLength(80);
            // AP-287：调用者身份，老库由 ApiLogs.sql 幂等补列。
            entity.Property(x => x.CallerIdentity).HasMaxLength(200);
            // AP-272：MCP 请求/响应正文；老库由 ApiLogs.sql 幂等补列。
            entity.Property(x => x.RequestBody).HasColumnType("nvarchar(max)");
            entity.Property(x => x.ResponseBody).HasColumnType("nvarchar(max)");
            // AP-247：响应体大小（字节），默认 0，老库由 SchemaSynchronizer 补列。
            entity.Property(x => x.ResponseBytes).HasDefaultValue(0L);
            // AP-192：不为 [McpTool] 建索引——表脚本逐字执行早于补列，老库上该列尚不存在。
            entity.HasIndex(x => x.RequestedAtUnixMs);
            entity.HasIndex(x => x.DurationMs);
        });

        modelBuilder.Entity<DatabaseObjectExecutionLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.ObjectType).HasMaxLength(32).IsRequired();
            entity.Property(x => x.ObjectName).HasMaxLength(256).IsRequired();
            entity.Property(x => x.Operation).HasMaxLength(64);
            entity.Property(x => x.ErrorMessage).HasMaxLength(1000);
            entity.Property(x => x.ParametersJson).HasColumnType("nvarchar(max)");
            entity.HasIndex(x => x.ExecutedAtUnixMs);
            entity.HasIndex(x => new { x.ObjectName, x.ExecutedAtUnixMs });
            entity.HasIndex(x => x.DurationMs);
        });

        // AP-296：MCP 请求/响应正文单独存表（主键 ApiLogId，与 ApiLogs 一对一）。
        modelBuilder.Entity<ApiLogPayload>(entity =>
        {
            entity.ToTable("ApiLogPayloads", "system");
            entity.HasKey(x => x.ApiLogId);
            entity.Property(x => x.ApiLogId).ValueGeneratedNever();
            entity.Property(x => x.RequestBody).HasColumnType("nvarchar(max)");
            entity.Property(x => x.ResponseBody).HasColumnType("nvarchar(max)");
        });

        modelBuilder.Entity<AutomationSetting>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).ValueGeneratedNever();
        });

        // AP-176：系统变量表（单表 key/value）。
        modelBuilder.Entity<SystemVariable>(entity =>
        {
            entity.HasKey(x => x.Key);
            entity.Property(x => x.Key).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Value).HasMaxLength(500).IsRequired();
        });

        // AP-253：界面展示配置表（全局配置 ScopeKey='global'，个人配置 ScopeKey='user:{userId}'）。
        modelBuilder.Entity<UiSetting>(entity =>
        {
            entity.HasKey(x => new { x.ScopeKey, x.Key });
            entity.Property(x => x.ScopeKey).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Key).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Value).IsRequired();
            entity.Property(x => x.UpdatedBy).HasMaxLength(120);
        });

        // AP-253：系统监控历史采样表。
        modelBuilder.Entity<SystemMetricSample>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).ValueGeneratedOnAdd();
            entity.HasIndex(x => x.CollectedAtUtc);
        });

        // AP-317：数据库视图只读映射；列类别按字符串枚举转换，与 BoardColumns.Category 一致。
        modelBuilder.Entity<ProjectIssueStatsRow>(entity =>
        {
            entity.HasNoKey();
            entity.ToView("vwProjectIssueStats", "dbo");
        });

        modelBuilder.Entity<IssueDashboardFactRow>(entity =>
        {
            entity.HasNoKey();
            entity.ToView("vwIssueDashboardFacts", "dbo");
            entity.Property(x => x.Type).HasConversion<string>();
            entity.Property(x => x.Priority).HasConversion<string>();
            entity.Property(x => x.ColumnCategory).HasConversion<string>();
        });

        modelBuilder.Entity<AutomationRunLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.TaskKey).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Trigger).HasMaxLength(16).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(2000).IsRequired();
            entity.HasIndex(x => new { x.TaskKey, x.RanAtUtc });
        });

        // AP-219：Release 发布日志。
        modelBuilder.Entity<ReleaseLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.ProjectName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.ReleaseId).HasMaxLength(64);
            // AP-266：发布环境与关联的 release 工单编号。
            entity.Property(x => x.Environment).HasMaxLength(64);
            entity.Property(x => x.ReleaseTicketKey).HasMaxLength(64);
            entity.HasIndex(x => x.StartedAtUtc);
        });

        // AP-306：前端客户端错误上报表。
        modelBuilder.Entity<ClientErrorLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Source).HasMaxLength(32).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(500).IsRequired();
            entity.Property(x => x.Stack).HasMaxLength(4000);
            entity.Property(x => x.Route).HasMaxLength(300);
            entity.Property(x => x.CorrelationId).HasMaxLength(64);
            entity.Property(x => x.UserAgent).HasMaxLength(500);
            entity.HasIndex(x => x.CreatedAtUtc);
        });

        // AP-220：Agent 处理日志。
        modelBuilder.Entity<AgentActivityLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.ProjectName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.AgentName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.IssueKey).HasMaxLength(32);
            entity.Property(x => x.Summary).HasMaxLength(1000);
            entity.HasIndex(x => x.ProcessedAtUtc);
        });

        // AP-211：Agent 管理（实时状态、当前任务与处理开始时间、最后心跳）。
        modelBuilder.Entity<Agent>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(120).IsRequired();
            entity.Property(x => x.AgentType).HasMaxLength(40).IsRequired();
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.CurrentIssueKey).HasMaxLength(32);
            entity.Property(x => x.CurrentTask).HasMaxLength(500);
            entity.HasIndex(x => x.Name).IsUnique();
            entity.HasIndex(x => x.Status);
        });

        // AP-211：Agent 指令队列（页面下发开始 / 结束 / 指令，Agent 拉取确认）。
        modelBuilder.Entity<AgentCommand>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.AgentName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.CommandType).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(1000);
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Result).HasMaxLength(1000);
            entity.HasIndex(x => new { x.AgentName, x.Status });
            entity.HasIndex(x => x.CreatedAtUtc);
        });

        // AP-281：Agent 心跳 / 工作状态上报记录。
        modelBuilder.Entity<AgentHeartbeat>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.AgentName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.CurrentIssueKey).HasMaxLength(32);
            entity.Property(x => x.CurrentTask).HasMaxLength(500);
            entity.HasIndex(x => new { x.AgentId, x.ReportedAtUtc });
            entity.HasIndex(x => x.ReportedAtUtc);
        });

        // AP-261：WorkBuddy 开放平台对接配置（单行表，Id 固定为 1）。
        modelBuilder.Entity<WorkBuddyIntegration>(entity =>
        {
            entity.ToTable("WorkBuddyIntegrations", "automation");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).ValueGeneratedNever();
            entity.Property(x => x.ClientId).HasMaxLength(200).IsRequired();
            entity.Property(x => x.ClientSecret).HasMaxLength(500).IsRequired();
            entity.Property(x => x.RedirectUri).HasMaxLength(500).IsRequired();
            entity.Property(x => x.OpenId).HasMaxLength(100);
            entity.Property(x => x.OAuthState).HasMaxLength(100);
            entity.Property(x => x.LocalApiBaseUrl).HasMaxLength(500);
            entity.Property(x => x.LocalApiToken).HasMaxLength(500);
            entity.Property(x => x.LastError).HasMaxLength(1000);
        });

        // 本机任务桥接队列（frp 直连不可用时由本机 worker 轮询领取）。
        modelBuilder.Entity<LocalTask>(entity =>
        {
            entity.ToTable("LocalTasks", "automation");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).UseIdentityColumn();
            entity.Property(x => x.Instruction).IsRequired();
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Error).HasMaxLength(1000);
            entity.HasIndex(x => x.Status);
        });

        // AP-296：WorkBuddy 任务下发异步作业。
        modelBuilder.Entity<WorkBuddySendJob>(entity =>
        {
            entity.ToTable("WorkBuddySendJobs", "automation");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).UseIdentityColumn();
            entity.Property(x => x.AgentName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Content).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.RedirectUri).HasMaxLength(500).IsRequired();
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Mode).HasMaxLength(20);
            entity.Property(x => x.MessageId).HasMaxLength(200);
            entity.Property(x => x.RequestId).HasMaxLength(200);
            entity.Property(x => x.Error).HasMaxLength(1000);
            entity.HasIndex(x => new { x.Status, x.Id });
        });

        // AP-296：系统告警事件。
        modelBuilder.Entity<SystemAlert>(entity =>
        {
            entity.ToTable("SystemAlerts", "system");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).UseIdentityColumn();
            entity.Property(x => x.Type).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Severity).HasMaxLength(16).IsRequired();
            entity.Property(x => x.Title).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.Status).HasMaxLength(16).IsRequired();
            entity.Property(x => x.AcknowledgedBy).HasMaxLength(120);
            entity.Property(x => x.OccurrenceCount).HasDefaultValue(1);
            entity.HasIndex(x => new { x.Status, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.Type, x.CreatedAtUtc });
        });
    }
}
