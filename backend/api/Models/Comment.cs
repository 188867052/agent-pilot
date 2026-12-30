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

    /// <summary>AP-348：各 Agent 通过 MCP 读取该评论的已读回执。</summary>
    public ICollection<AgentCommentRead> AgentReads { get; set; } = new List<AgentCommentRead>();
}

/// <summary>一条评论对每个 Agent 最多保留一条已读回执。</summary>
public sealed class AgentCommentRead
{
    public int CommentId { get; set; }
    public Comment? Comment { get; set; }
    public required string AgentName { get; set; }
    public DateTime ReadAtUtc { get; set; }
}
