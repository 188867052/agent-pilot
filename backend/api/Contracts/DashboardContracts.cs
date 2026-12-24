using AgentPilot.Api.Models;

namespace AgentPilot.Api.Contracts;

public sealed record StatusCountDto(int ColumnId, string Name, ColumnCategory Category, int Count);

public sealed record TypeCountDto(IssueType Type, int Count);

public sealed record PriorityCountDto(IssuePriority Priority, int Count);

public sealed record AssigneeCountDto(int? UserId, string Name, string? Email, string AvatarColor, int Count);

public sealed record SprintProgressDto(
    int Id,
    string Name,
    int Total,
    int Done,
    int TotalPoints,
    int DonePoints,
    DateTime? EndDate);

public sealed record DailyCountDto(string Date, int Count);

public sealed record DashboardDto(
    int TotalIssues,
    int OpenIssues,
    int DoneIssues,
    int UnassignedIssues,
    double CompletionRate,
    IReadOnlyList<StatusCountDto> ByStatus,
    IReadOnlyList<TypeCountDto> ByType,
    IReadOnlyList<PriorityCountDto> ByPriority,
    IReadOnlyList<AssigneeCountDto> ByAssignee,
    SprintProgressDto? ActiveSprint,
    IReadOnlyList<DailyCountDto> CreatedLast14Days);
