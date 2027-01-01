using System.Linq.Expressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Mapping;

/// <summary>
/// 问题列表的 SQL 投影（评论数 / 附件数在数据库里算，避免 N+1），
/// 所有列表接口共用这一份定义，保证字段一致。
/// </summary>
public static class IssueProjection
{
    public static readonly Expression<Func<Issue, IssueSummaryDto>> Summary = issue => new IssueSummaryDto(
        issue.Id,
        issue.Project!.Key + "-" + issue.Number.ToString(),
        issue.Title,
        issue.Type,
        issue.Priority,
        issue.ColumnId,
        issue.Column!.Name,
        issue.Column.Category,
        issue.SprintId,
        issue.Assignee == null
            ? null
            : new UserDto(
                issue.Assignee.Id,
                issue.Assignee.Email,
                issue.Assignee.DisplayName,
                issue.Assignee.AvatarColor),
        issue.StoryPoints,
        issue.Comments.Count,
        issue.Attachments.Count,
        issue.UpdatedAtUtc,
        issue.DueDate,
        issue.Rank,
        issue.AutoExecute,
        issue.CreatedAtUtc,
        issue.IsHotfix,
        issue.DocumentationUrl,
        issue.RequirementDocument);
}
