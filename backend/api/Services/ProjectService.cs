using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AutoMapper;
using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Services;

public sealed partial class ProjectService(AppDbContext db, ProjectAccessService access, IMapper mapper, IHttpClientFactory httpFactory)
{
    [GeneratedRegex(@"https?://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\s|/|<|""|$)", RegexOptions.IgnoreCase)]
    private static partial Regex GitHubRepoPattern();

    private static readonly ColumnCategory[] DefaultColumnCategories =
        [ColumnCategory.Draft, ColumnCategory.Todo, ColumnCategory.InProgress, ColumnCategory.Done, ColumnCategory.Closed];

    private static readonly string[] DefaultColumnNames = ["Draft", "To Do", "In Progress", "Done", "Closed"];

    [GeneratedRegex("^[A-Z][A-Z0-9]{0,9}$")]
    private static partial Regex ProjectKeyPattern();

    public async Task<IReadOnlyList<ProjectSummaryDto>> ListAsync(int userId, CancellationToken cancellationToken)
    {
        var rows = await db.ProjectMembers
            .AsNoTracking()
            .Where(member => member.UserId == userId)
            .Select(member => new
            {
                member.Project!.Id,
                member.Project.Key,
                member.Project.Name,
                member.Project.Description,
                Lead = member.Project.Lead == null
                    ? null
                    : new UserDto(
                        member.Project.Lead.Id,
                        member.Project.Lead.Email,
                        member.Project.Lead.DisplayName,
                        member.Project.Lead.AvatarColor),
                IssueCount = member.Project.Issues.Count,
                // EF Core 无法把自定义扩展方法 IsDone() 翻译成 SQL，改成可翻译的枚举比较。
                OpenIssueCount = member.Project.Issues.Count(issue =>
                    issue.Column == null ||
                    (issue.Column.Category != ColumnCategory.Done && issue.Column.Category != ColumnCategory.Closed)),
                // JIRA-51: 卡片按列精确统计 TODO / In Progress / Done / Close，不合并 Done 与 Close。
                TodoCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.Todo),
                InProgressCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.InProgress),
                DoneCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.Done),
                CloseCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.Closed),
                MemberCount = member.Project.Members.Count,
                member.Project.AutoMergeAndDeploy,
                member.Project.SortOrder,
                member.Role
            })
            .ToListAsync(cancellationToken);

        return rows
            .Select(row => new ProjectSummaryDto(
                row.Id,
                row.Key,
                row.Name,
                row.Description,
                row.Lead,
                row.IssueCount,
                row.OpenIssueCount,
                row.TodoCount,
                row.InProgressCount,
                row.DoneCount,
                row.CloseCount,
                row.MemberCount,
                row.Role,
                row.AutoMergeAndDeploy,
                row.SortOrder))
            .OrderBy(row => row.SortOrder)
            .ThenBy(row => row.Name)
            .ToList();
    }

    /// <summary>AP-64: 按用户拖拽结果持久化首页项目卡片顺序。</summary>
    public async Task<IReadOnlyList<ProjectSummaryDto>> ReorderAsync(
        int userId,
        ReorderProjectsRequest request,
        CancellationToken cancellationToken)
    {
        var allowed = await db.ProjectMembers
            .AsNoTracking()
            .Where(member => member.UserId == userId)
            .Select(member => member.ProjectId)
            .ToListAsync(cancellationToken);
        var allowedSet = allowed.ToHashSet();
        var ids = request.OrderedIds ?? [];
        if (ids.Count == 0 || ids.Count != allowedSet.Count || ids.Distinct().Count() != ids.Count
            || !ids.All(allowedSet.Contains))
            throw new DomainException("项目排序列表必须包含当前用户可见的全部项目。");

        var projects = await db.Projects
            .Where(project => ids.Contains(project.Id))
            .ToListAsync(cancellationToken);
        var byId = projects.ToDictionary(project => project.Id);
        for (var index = 0; index < ids.Count; index++)
            byId[ids[index]].SortOrder = index * 10;
        await db.SaveChangesAsync(cancellationToken);

        return await ListAsync(userId, cancellationToken);
    }

    public async Task<ProjectDetailDto> GetAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, membership) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        return await BuildDetailAsync(project, membership, cancellationToken);
    }

    public async Task<ProjectDetailDto> CreateAsync(int userId, CreateProjectRequest request, CancellationToken cancellationToken)
    {
        var key = (request.Key ?? string.Empty).Trim().ToUpperInvariant();
        var name = (request.Name ?? string.Empty).Trim();

        if (!ProjectKeyPattern().IsMatch(key))
            throw new DomainException("项目标识需为 1-10 位大写字母或数字，且以字母开头。");
        if (name.Length == 0)
            throw new DomainException("请输入项目名称。");
        if (await db.Projects.AnyAsync(project => project.Key == key, cancellationToken))
            throw new DomainException("项目标识已被使用。", StatusCodes.Status409Conflict);

        var now = DateTime.UtcNow;
        var project = new Project
        {
            Key = key,
            Name = name,
            Description = TextOrNull(request.Description),
            LeadUserId = userId,
            AutoMergeAndDeploy = request.AutoMergeAndDeploy ?? true,
            SortOrder = (await db.Projects.MaxAsync(project => (int?)project.SortOrder, cancellationToken) ?? 0) + 10,
            CreatedAtUtc = now
        };

        for (var index = 0; index < DefaultColumnNames.Length; index++)
        {
            project.Columns.Add(new BoardColumn
            {
                Name = DefaultColumnNames[index],
                Category = DefaultColumnCategories[index],
                SortOrder = index,
                WipLimit = DefaultColumnCategories[index] == ColumnCategory.InProgress ? 5 : null
            });
        }

        var membership = new ProjectMember
        {
            UserId = userId,
            Role = ProjectRole.Admin,
            JoinedAtUtc = now
        };
        project.Members.Add(membership);

        db.Projects.Add(project);
        await db.SaveChangesAsync(cancellationToken);

        return await GetAsync(project.Key, userId, cancellationToken);
    }

    public async Task<ProjectDetailDto> UpdateAsync(
        string projectKey,
        int userId,
        UpdateProjectRequest request,
        CancellationToken cancellationToken)
    {
        var (project, membership) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
            throw new DomainException("请输入项目名称。");

        project.Name = name;
        project.Description = TextOrNull(request.Description);
        if (request.AutoMergeAndDeploy is bool autoMergeAndDeploy)
            project.AutoMergeAndDeploy = autoMergeAndDeploy;

        if (request.LeadUserId is int leadUserId)
        {
            await access.EnsureMemberAsync(project.Id, leadUserId, cancellationToken);
            project.LeadUserId = leadUserId;
        }

        await db.SaveChangesAsync(cancellationToken);
        return await BuildDetailAsync(project, membership, cancellationToken);
    }

    public async Task<IReadOnlyList<MemberDto>> ListMembersAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var members = await db.ProjectMembers
            .AsNoTracking()
            .Where(member => member.ProjectId == project.Id)
            .Include(member => member.User)
            .OrderBy(member => member.User!.DisplayName)
            .ToListAsync(cancellationToken);

        return members
            .Select(member => new MemberDto(mapper.Map<UserDto>(member.User!), member.Role, member.JoinedAtUtc))
            .ToList();
    }

    public async Task<MemberDto> AddMemberAsync(
        string projectKey,
        int userId,
        AddMemberRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var email = (request.Email ?? string.Empty).Trim().ToLowerInvariant();

        var user = await db.Users.FirstOrDefaultAsync(item => item.Email == email, cancellationToken)
            ?? throw new DomainException("该邮箱对应的账号不存在。", StatusCodes.Status404NotFound);

        if (await db.ProjectMembers.AnyAsync(
                item => item.ProjectId == project.Id && item.UserId == user.Id, cancellationToken))
            throw new DomainException("该用户已经是项目成员。", StatusCodes.Status409Conflict);

        var role = request.Role ?? ProjectRole.Member;
        var membership = new ProjectMember
        {
            ProjectId = project.Id,
            UserId = user.Id,
            Role = role,
            JoinedAtUtc = DateTime.UtcNow
        };

        db.ProjectMembers.Add(membership);
        await db.SaveChangesAsync(cancellationToken);

        return new MemberDto(mapper.Map<UserDto>(user), membership.Role, membership.JoinedAtUtc);
    }

    public async Task UpdateMemberRoleAsync(
        string projectKey,
        int userId,
        int memberUserId,
        UpdateMemberRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == project.Id && item.UserId == memberUserId, cancellationToken)
            ?? throw new DomainException("该用户不是项目成员。", StatusCodes.Status404NotFound);

        if (membership.Role == ProjectRole.Admin && request.Role != ProjectRole.Admin)
            await EnsureAnotherAdminAsync(project.Id, memberUserId, cancellationToken);

        membership.Role = request.Role;
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task RemoveMemberAsync(string projectKey, int userId, int memberUserId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == project.Id && item.UserId == memberUserId, cancellationToken)
            ?? throw new DomainException("该用户不是项目成员。", StatusCodes.Status404NotFound);

        if (membership.Role == ProjectRole.Admin)
            await EnsureAnotherAdminAsync(project.Id, memberUserId, cancellationToken);

        // 移除成员后其名下问题回到未指派，避免看板出现“幽灵负责人”。
        await db.Issues
            .Where(issue => issue.ProjectId == project.Id && issue.AssigneeId == memberUserId)
            .ExecuteUpdateAsync(setters => setters.SetProperty(issue => issue.AssigneeId, (int?)null), cancellationToken);

        db.ProjectMembers.Remove(membership);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task EnsureAnotherAdminAsync(int projectId, int excludedUserId, CancellationToken cancellationToken)
    {
        var admins = await db.ProjectMembers
            .CountAsync(item => item.ProjectId == projectId && item.UserId != excludedUserId && item.Role == ProjectRole.Admin, cancellationToken);

        if (admins == 0)
            throw new DomainException("项目至少需要保留一名管理员。");
    }

    private async Task<ProjectDetailDto> BuildDetailAsync(
        Project project,
        ProjectMember membership,
        CancellationToken cancellationToken)
    {
        var members = await db.ProjectMembers
            .AsNoTracking()
            .Where(item => item.ProjectId == project.Id)
            .Include(item => item.User)
            .OrderBy(item => item.User!.DisplayName)
            .ToListAsync(cancellationToken);

        return new ProjectDetailDto(
            project.Id,
            project.Key,
            project.Name,
            project.Description,
            project.Lead == null ? null : mapper.Map<UserDto>(project.Lead),
            membership.Role,
            project.Columns.OrderBy(column => column.SortOrder).Select(column => mapper.Map<ColumnDto>(column)).ToList(),
            members.Select(item => new MemberDto(mapper.Map<UserDto>(item.User!), item.Role, item.JoinedAtUtc)).ToList(),
            project.AutoMergeAndDeploy);
    }

    /// <summary>AP-95: 从项目描述的 GitHub 仓库地址读取 README.md 原文，由前端按 Markdown 渲染。</summary>
    public async Task<ProjectReadmeDto?> GetReadmeAsync(
        string projectKey,
        int userId,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var match = GitHubRepoPattern().Match(project.Description ?? string.Empty);
        if (!match.Success) return null;

        var owner = match.Groups[1].Value;
        var repo = match.Groups[2].Value;
        var repoUrl = $"https://github.com/{owner}/{repo}";
        using var http = httpFactory.CreateClient();
        http.DefaultRequestHeaders.UserAgent.ParseAdd("JiraLite-README/1.0");

        // 优先使用 GitHub Contents API（raw.githubusercontent 在部分网络下较慢或超时）。
        foreach (var branch in new[] { "main", "master" })
        {
            foreach (var name in new[] { "README.md", "readme.md", "README.MD" })
            {
                var apiUrl = $"https://api.github.com/repos/{owner}/{repo}/contents/{name}?ref={branch}";
                try
                {
                    using var response = await http.GetAsync(apiUrl, cancellationToken);
                    if (!response.IsSuccessStatusCode) continue;
                    using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
                    if (!doc.RootElement.TryGetProperty("content", out var content)) continue;
                    var encoded = content.GetString()?.Replace("\n", "", StringComparison.Ordinal);
                    if (string.IsNullOrWhiteSpace(encoded)) continue;
                    var markdown = Encoding.UTF8.GetString(Convert.FromBase64String(encoded));
                    if (string.IsNullOrWhiteSpace(markdown)) continue;
                    return new ProjectReadmeDto(repoUrl, $"{repoUrl}/blob/{branch}/{name}", markdown);
                }
                catch (Exception ex) when (ex is HttpRequestException or JsonException or FormatException)
                {
                    // 继续尝试其它分支/文件名或 raw 地址。
                }
            }
        }

        foreach (var branch in new[] { "main", "master" })
        {
            var url = $"https://raw.githubusercontent.com/{owner}/{repo}/{branch}/README.md";
            try
            {
                using var response = await http.GetAsync(url, cancellationToken);
                if (!response.IsSuccessStatusCode) continue;
                var markdown = await response.Content.ReadAsStringAsync(cancellationToken);
                if (string.IsNullOrWhiteSpace(markdown)) continue;
                return new ProjectReadmeDto(repoUrl, $"{repoUrl}/blob/{branch}/README.md", markdown);
            }
            catch (HttpRequestException)
            {
                // 网络不可达时继续尝试下一个分支，最终返回 null。
            }
        }
        return null;
    }

    private static string? TextOrNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
