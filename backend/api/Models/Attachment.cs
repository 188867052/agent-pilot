namespace AgentPilot.Api.Models;

/// <summary>
/// 附件内容直接存在 SQLite 的 BLOB 列里：本地单机部署不需要额外文件目录，
/// 备份 / 迁移只需拷贝一个 .db 文件。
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
