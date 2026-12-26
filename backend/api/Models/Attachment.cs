namespace AgentPilot.Api.Models;

/// <summary>
/// 附件内容直接存在 SQL Server 的 VARBINARY(MAX) 列里：无需额外文件目录，
/// 备份 / 迁移随数据库一起完成。
/// </summary>
public sealed class Attachment
{
    public int Id { get; set; }

    public int IssueId { get; set; }
    public Issue? Issue { get; set; }

    public int UploaderId { get; set; }
    public User? Uploader { get; set; }

    public required string FileName { get; set; }
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public byte[] Content { get; set; } = [];

    public DateTime CreatedAtUtc { get; set; }
}
