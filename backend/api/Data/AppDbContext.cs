using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Data;

/// <summary>
/// 表结构与索引的唯一来源是 <c>Migrations/Tables/*.sql</c>；
/// 这里的配置只负责键、类型转换与关系，不创建数据库结构。
/// </summary>
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<ProjectMember> ProjectMembers => Set<ProjectMember>();
    public DbSet<BoardColumn> BoardColumns => Set<BoardColumn>();
    public DbSet<Sprint> Sprints => Set<Sprint>();
    public DbSet<Issue> Issues => Set<Issue>();
    public DbSet<Comment> Comments => Set<Comment>();
    public DbSet<Attachment> Attachments => Set<Attachment>();
    public DbSet<IssueHistory> IssueHistories => Set<IssueHistory>();
    public DbSet<ApiLog> ApiLogs => Set<ApiLog>();
    public DbSet<AutomationSetting> AutomationSettings => Set<AutomationSetting>();
    public DbSet<AutomationRunLog> AutomationRunLogs => Set<AutomationRunLog>();
    public DbSet<SystemVariable> SystemVariables => Set<SystemVariable>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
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

        modelBuilder.Entity<Comment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Body).HasMaxLength(4000).IsRequired();
            entity.HasIndex(x => new { x.IssueId, x.Id });
            entity.HasOne(x => x.Issue).WithMany(x => x.Comments).HasForeignKey(x => x.IssueId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Author).WithMany().HasForeignKey(x => x.AuthorId)
                .OnDelete(DeleteBehavior.Restrict);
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
            // AP-192：不为 [McpTool] 建索引——表脚本逐字执行早于补列，老库上该列尚不存在。
            entity.HasIndex(x => x.RequestedAtUnixMs);
            entity.HasIndex(x => x.DurationMs);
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

        modelBuilder.Entity<AutomationRunLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.TaskKey).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Trigger).HasMaxLength(16).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(2000).IsRequired();
            entity.HasIndex(x => new { x.TaskKey, x.RanAtUtc });
        });
    }
}
