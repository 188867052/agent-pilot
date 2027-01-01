using System.ComponentModel.DataAnnotations;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Contracts;

public sealed record IssueSummaryDto(
    int Id,
    string Key,
    string Title,
    IssueType Type,
    IssuePriority Priority,
    int ColumnId,
    string ColumnName,
    ColumnCategory ColumnCategory,
    int? SprintId,
    UserDto? Assignee,
    int? StoryPoints,
    int CommentCount,
    int AttachmentCount,
    DateTime UpdatedAtUtc,
    DateTime? DueDate,
    double Rank,
    bool AutoExecute,
    DateTime CreatedAtUtc,
    bool IsHotfix = false,
    string? DocumentationUrl = null,
    string? RequirementDocument = null);

public sealed record IssueDetailDto(
    int Id,
    string Key,
    string Title,
    string? Description,
    IssueType Type,
    IssuePriority Priority,
    int ProjectId,
    string ProjectKey,
    string ProjectName,
    ColumnDto Column,
    int? SprintId,
    string? SprintName,
    UserDto? Assignee,
    UserDto Reporter,
    int? StoryPoints,
    DateTime? DueDate,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc,
    DateTime? CompletedAtUtc,
    double Rank,
    bool AutoExecute,
    IReadOnlyList<CommentDto> Comments,
    IReadOnlyList<AttachmentDto> Attachments,
    bool IsHotfix = false,
    string? DocumentationUrl = null,
    string? RequirementDocument = null);

/// <summary>AP-326：详情页 hotfix 开关（仅项目管理员可设置）。</summary>
public sealed record SetHotfixRequest(bool IsHotfix);

public sealed record CreateIssueRequest(
    [Required, MaxLength(255)] string Title,
    [MaxLength(8000)] string? Description,
    IssueType? Type,
    IssuePriority? Priority,
    int? ColumnId,
    int? SprintId,
    int? AssigneeId,
    int? StoryPoints,
    DateTime? DueDate,
    bool? AutoExecute,
    // AP-345：每个工单可有自己的需求/总结文档链接与需求文档正文。
    [MaxLength(2000)] string? DocumentationUrl = null,
    [MaxLength(20000)] string? RequirementDocument = null);

public sealed record UpdateIssueRequest(
    [MaxLength(255)] string? Title,
    [MaxLength(8000)] string? Description,
    IssueType? Type,
    IssuePriority? Priority,
    int? ColumnId,
    int? SprintId,
    int? AssigneeId,
    int? StoryPoints,
    DateTime? DueDate,
    bool? AutoExecute,
    // AP-212：编辑弹窗改项目时传目标项目 Key；为空/与当前项目一致则不迁移。
    string? TargetProjectKey = null,
    // AP-345：null = 本次请求未携带该字段（保持不变）；空字符串 = 显式清空。
    [MaxLength(2000)] string? DocumentationUrl = null,
    [MaxLength(20000)] string? RequirementDocument = null);

/// <summary>拖拽：移动到目标列，落到 BeforeIssueId 之前（为空则落在列尾）。AP-213：ExpectedFromColumnId 非空时做条件移动（CAS），仅当工单当前仍在该列才执行。</summary>
public sealed record MoveIssueRequest(int ColumnId, int? BeforeIssueId, int? ExpectedFromColumnId = null);

public sealed record AssignSprintRequest(int? SprintId);

public sealed record CommentDto(
    int Id,
    string Body,
    UserDto Author,
    DateTime CreatedAtUtc,
    DateTime? UpdatedAtUtc,
    IReadOnlyList<AgentCommentReadDto> AgentReads,
    bool IsPinned = false,
    DateTime? PinnedAtUtc = null);

public sealed record AgentCommentReadDto(string AgentName, DateTime ReadAtUtc);

public sealed record AddCommentRequest([Required, MaxLength(4000)] string Body);

public sealed record UpdateCommentRequest([Required, MaxLength(4000)] string Body);

/// <summary>AP-322：评论置顶/取消置顶（仅项目管理员）。</summary>
public sealed record UpdateCommentPinRequest(bool IsPinned);

public sealed record AttachmentDto(
    int Id,
    string FileName,
    string ContentType,
    long SizeBytes,
    UserDto Uploader,
    DateTime CreatedAtUtc);

/// <summary>字段变更历史条目。</summary>
public sealed record IssueHistoryDto(
    int Id,
    string Field,
    string FieldLabel,
    string? OldValue,
    string? NewValue,
    UserDto Actor,
    DateTime CreatedAtUtc);

/// <summary>AP-227：相关工单条目（关联列表与添加弹窗搜索共用）。</summary>
public sealed record RelatedIssueDto(
    int Id,
    string Key,
    string Title,
    string ProjectName,
    ColumnCategory ColumnCategory,
    string ColumnName,
    bool IsReference = false,
    // AP-321：关联类型（Related / Dependency「依赖」）。
    string? LinkType = null,
    // AP-360：依赖方向。Outgoing=本工单依赖对方，Incoming=对方依赖本工单；Related 与引用为 null。
    string? LinkDirection = null);

public sealed record AddRelatedIssueRequest(int RelatedIssueId, string? LinkType = null);

/// <summary>服务端分页结果，供评论 / 变更历史等列表使用。</summary>
public sealed record PagedResult<T>(
    IReadOnlyList<T> Items,
    int Page,
    int PageSize,
    int Total,
    int TotalPages);
