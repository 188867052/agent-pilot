using System.ComponentModel.DataAnnotations;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Contracts;

public sealed record ProjectSummaryDto(
    int Id,
    string Key,
    string Name,
    string? Description,
    UserDto? Lead,
    int IssueCount,
    int OpenIssueCount,
    int TodoCount,
    int InProgressCount,
    int WaitingReplyCount,
    int PendingReleaseCount,
    int DoneCount,
    int CloseCount,
    int MemberCount,
    ProjectRole MyRole,
    bool AutoMergeAndDeploy = true,
    int SortOrder = 0,
    string? DefaultReleaseEnvironment = null,
    string? DocumentationUrl = null,
    int TestingCount = 0);

public sealed record ProjectDetailDto(
    int Id,
    string Key,
    string Name,
    string? Description,
    UserDto? Lead,
    ProjectRole MyRole,
    IReadOnlyList<ColumnDto> Columns,
    IReadOnlyList<MemberDto> Members,
    bool AutoMergeAndDeploy = true,
    string? DefaultReleaseEnvironment = null,
    string? DocumentationUrl = null);

public sealed record CreateProjectRequest(
    [Required, MaxLength(10)] string Key,
    [Required, MaxLength(120)] string Name,
    [MaxLength(1000)] string? Description,
    bool? AutoMergeAndDeploy = null);

public sealed record UpdateProjectRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(1000)] string? Description,
    int? LeadUserId,
    bool? AutoMergeAndDeploy = null,
    [MaxLength(10)] string? Key = null,
    [MaxLength(64)] string? DefaultReleaseEnvironment = null,
    [MaxLength(2000)] string? DocumentationUrl = null);

public sealed record MemberDto(UserDto User, ProjectRole Role, DateTime JoinedAtUtc);

public sealed record AddMemberRequest(
    [Required, EmailAddress, MaxLength(320)] string Email,
    ProjectRole? Role);

public sealed record UpdateMemberRequest(ProjectRole Role);

public sealed record ColumnDto(int Id, string Name, ColumnCategory Category, int SortOrder, int? WipLimit);

public sealed record CreateColumnRequest(
    [Required, MaxLength(60)] string Name,
    ColumnCategory? Category,
    int? WipLimit);

public sealed record UpdateColumnRequest(string? Name, ColumnCategory? Category, int? WipLimit);

public sealed record ReorderColumnsRequest([Required] IReadOnlyList<int> OrderedIds);

/// <summary>AP-64: 首页项目卡片拖拽排序，按传入的项目 Id 顺序持久化。</summary>
public sealed record ReorderProjectsRequest([Required] IReadOnlyList<int> OrderedIds);

/// <summary>AP-95: 项目 GitHub README 文档内容。</summary>
public sealed record ProjectReadmeDto(string RepoUrl, string ReadmeUrl, string Markdown);
