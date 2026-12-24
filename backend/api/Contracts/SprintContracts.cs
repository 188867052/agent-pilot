using System.ComponentModel.DataAnnotations;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Contracts;

public sealed record SprintDto(
    int Id,
    string Name,
    string? Goal,
    SprintState State,
    DateTime? StartDate,
    DateTime? EndDate,
    int IssueCount,
    int DoneCount,
    int TotalPoints,
    int DonePoints);

public sealed record SprintWithIssuesDto(SprintDto Sprint, IReadOnlyList<IssueSummaryDto> Issues);

public sealed record BacklogDto(
    IReadOnlyList<SprintWithIssuesDto> Sprints,
    IReadOnlyList<IssueSummaryDto> BacklogIssues,
    IReadOnlyList<SprintDto> CompletedSprints);

public sealed record BoardColumnDto(ColumnDto Column, IReadOnlyList<IssueSummaryDto> Issues);

public sealed record BoardDto(
    IReadOnlyList<BoardColumnDto> Columns,
    SprintDto? ActiveSprint,
    IReadOnlyList<SprintDto> Sprints);

public sealed record CreateSprintRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(500)] string? Goal,
    DateTime? StartDate,
    DateTime? EndDate);

public sealed record UpdateSprintRequest(
    [MaxLength(120)] string? Name,
    [MaxLength(500)] string? Goal,
    DateTime? StartDate,
    DateTime? EndDate);
