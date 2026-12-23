using System.ComponentModel.DataAnnotations;
using JiraLite.Api.Models;

namespace JiraLite.Api.Contracts;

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
    int DoneCount,
    int CloseCount,
    int MemberCount,
    ProjectRole MyRole,
    bool AutoMergeAndDeploy = true);

public sealed record ProjectDetailDto(
    int Id,
    string Key,
    string Name,
    string? Description,
    UserDto? Lead,
    ProjectRole MyRole,
    IReadOnlyList<ColumnDto> Columns,
    IReadOnlyList<MemberDto> Members,
    bool AutoMergeAndDeploy = true);

public sealed record CreateProjectRequest(
    [Required, MaxLength(10)] string Key,
    [Required, MaxLength(120)] string Name,
    [MaxLength(1000)] string? Description,
    bool? AutoMergeAndDeploy = null);

public sealed record UpdateProjectRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(1000)] string? Description,
    int? LeadUserId,
    bool? AutoMergeAndDeploy = null);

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
