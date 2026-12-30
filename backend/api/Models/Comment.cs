namespace AgentPilot.Api.Models;

public sealed class Comment
{
    public int Id { get; set; }

    public int IssueId { get; set; }
    public Issue? Issue { get; set; }

    public int AuthorId { get; set; }
    public User? Author { get; set; }

    public required string Body { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? UpdatedAtUtc { get; set; }

    /// <summary>AP-322：管理员置顶的评论排在列表最前。</summary>
    public bool IsPinned { get; set; }
    public DateTime? PinnedAtUtc { get; set; }
}
