using System.Text.RegularExpressions;
using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

public sealed partial class ProjectService(AppDbContext db, ProjectAccessService access, IMapper mapper)
{
    [GeneratedRegex(@"https?://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\s|/|<|""|$)", RegexOptions.IgnoreCase)]
    private static partial Regex GitHubRepoPattern();

    [GeneratedRegex(@"^[A-Za-z0-9_-]{1,20}$")]
    private static partial Regex ProjectKeyFilePattern();

    // AP-268：新建项目默认列（进行中与待验收之间插入「待发布」）；AP-283：进行中与待发布之间再插入「待回复」。
    private static readonly ColumnCategory[] DefaultColumnCategories =
        [ColumnCategory.Draft, ColumnCategory.Todo, ColumnCategory.InProgress, ColumnCategory.WaitingReply,
         ColumnCategory.PendingRelease, ColumnCategory.PendingReview, ColumnCategory.Closed];

    private static readonly string[] DefaultColumnNames =
        ["Draft", "Todo", "In Progress", "Waiting Reply", "Pending Release", "Pending Verification", "Closed"];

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
                    (issue.Column.Category != ColumnCategory.PendingReview && issue.Column.Category != ColumnCategory.Closed)),
                // JIRA-51: 卡片按列精确统计 TODO / In Progress / Done / Close，不合并 Done 与 Close。
                TodoCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.Todo),
                InProgressCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.InProgress),
                WaitingReplyCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.WaitingReply),
                PendingReleaseCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.PendingRelease),
                DoneCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.PendingReview),
                CloseCount = member.Project.Issues.Count(issue =>
                    issue.Column != null && issue.Column.Category == ColumnCategory.Closed),
                MemberCount = member.Project.Members.Count,
                member.Project.AutoMergeAndDeploy,
                member.Project.SortOrder,
                member.Project.DefaultReleaseEnvironment,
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
                row.WaitingReplyCount,
                row.PendingReleaseCount,
                row.DoneCount,
                row.CloseCount,
                row.MemberCount,
                row.Role,
                row.AutoMergeAndDeploy,
                row.SortOrder,
                row.DefaultReleaseEnvironment))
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

        // TANKBATTLE-30: 项目标识支持管理员重命名，issue key 由 Project.Key + 序号实时拼出，无需迁移。
        if (!string.IsNullOrWhiteSpace(request.Key))
        {
            var key = request.Key.Trim().ToUpperInvariant();
            if (!ProjectKeyPattern().IsMatch(key))
                throw new DomainException("项目标识需为 1-10 位大写字母或数字，且以字母开头。");
            if (key != project.Key)
            {
                if (await db.Projects.AnyAsync(item => item.Id != project.Id && item.Key == key, cancellationToken))
                    throw new DomainException("项目标识已被使用。", StatusCodes.Status409Conflict);
                project.Key = key;
            }
        }

        if (request.AutoMergeAndDeploy is bool autoMergeAndDeploy)
            project.AutoMergeAndDeploy = autoMergeAndDeploy;

        // AP-264：null = 本次请求未携带该字段（保持不变）；空字符串 = 显式清空；其余去空白后保存。
        if (request.DefaultReleaseEnvironment is not null)
        {
            var environment = TextOrNull(request.DefaultReleaseEnvironment);
            if (environment is { Length: > 64 })
                throw new DomainException("默认 release 环境长度不能超过 64 个字符。");
            project.DefaultReleaseEnvironment = environment;
        }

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
            project.AutoMergeAndDeploy,
            project.DefaultReleaseEnvironment);
    }

    /// <summary>
    /// AP-105: 从项目内静态文件 wwwroot/readme/{projectKey}.md 读取 README 原文（不访问 GitHub，避免慢请求）。
    /// </summary>
    public async Task<ProjectReadmeDto?> GetReadmeAsync(
        string projectKey,
        int userId,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        if (!ProjectKeyFilePattern().IsMatch(projectKey)) return null;

        var localPath = Path.Combine(AppContext.BaseDirectory, "wwwroot", "readme", projectKey + ".md");
        if (!File.Exists(localPath)) return null;
        var markdown = await File.ReadAllTextAsync(localPath, cancellationToken);
        if (string.IsNullOrWhiteSpace(markdown)) return null;

        var match = GitHubRepoPattern().Match(project.Description ?? string.Empty);
        var repoUrl = match.Success ? $"https://github.com/{match.Groups[1].Value}/{match.Groups[2].Value}" : "";
        return new ProjectReadmeDto(repoUrl, $"/readme/{projectKey}.md", markdown);
    }

    private static string? TextOrNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
