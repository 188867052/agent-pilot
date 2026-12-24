using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>种子数据的查询辅助，避免测试里写死自增 Id。</summary>
internal static class TestSeed
{
    public const string AdminEmail = "admin@jira.local";
    public const string MayaEmail = "maya@jira.local";
    public const string LeoEmail = "leo@jira.local";
    public const string SofiaEmail = "sofia@jira.local";
    public const string KaiEmail = "kai@jira.local";

    public static async Task<int> UserIdAsync(AppDbContext db, string email) =>
        await db.Users.Where(user => user.Email == email).Select(user => user.Id).SingleAsync();

    public static async Task<int> ProjectIdAsync(AppDbContext db, string projectKey) =>
        await db.Projects.Where(project => project.Key == projectKey).Select(project => project.Id).SingleAsync();

    public static async Task<int> ColumnIdAsync(AppDbContext db, string projectKey, string name) =>
        await db.BoardColumns
            .Where(column => column.Name == name && column.Project!.Key == projectKey)
            .Select(column => column.Id)
            .SingleAsync();

    public static async Task<int> IssueIdAsync(AppDbContext db, string projectKey, int number) =>
        await db.Issues
            .Where(issue => issue.Number == number && issue.Project!.Key == projectKey)
            .Select(issue => issue.Id)
            .SingleAsync();

    public static async Task<int> SprintIdAsync(AppDbContext db, string projectKey, string name) =>
        await db.Sprints
            .Where(sprint => sprint.Name == name && sprint.Project!.Key == projectKey)
            .Select(sprint => sprint.Id)
            .SingleAsync();
}
