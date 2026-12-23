namespace JiraLite.Api.Models;

/// <summary>项目级附件（新建项目时或项目设置中上传），与项目绑定、随项目删除级联清理。</summary>
public sealed class ProjectAttachment
{
    public int Id { get; set; }

    public int ProjectId { get; set; }
    public Project? Project { get; set; }

    public int UploaderId { get; set; }
    public User? Uploader { get; set; }

    public required string FileName { get; set; }
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public byte[] Content { get; set; } = [];

    public DateTime CreatedAtUtc { get; set; }
}
