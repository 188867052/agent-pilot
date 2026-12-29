namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-305：附件上传策略（显式配置单文件大小、单请求大小、扩展名 / MIME 白名单与图片 magic number 校验）。
/// 默认值见下方常量，可在 appsettings 的 AgentPilot:Attachments 节覆盖。
/// </summary>
public sealed class AttachmentPolicy
{
    public const long DefaultMaxBytesPerFile = 10 * 1024 * 1024;
    public const long DefaultMaxRequestBytes = DefaultMaxBytesPerFile + 1024 * 1024;

    /// <summary>单文件大小上限（字节）。</summary>
    public long MaxBytesPerFile { get; set; } = DefaultMaxBytesPerFile;

    /// <summary>单次上传请求体大小上限（字节，含 multipart 开销）。</summary>
    public long MaxRequestBytes { get; set; } = DefaultMaxRequestBytes;

    /// <summary>允许的扩展名（小写、含点）。</summary>
    public string[] AllowedExtensions { get; set; } =
    [
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp",
        ".pdf", ".txt", ".md", ".log", ".csv", ".json", ".xml",
        ".zip", ".xlsx", ".docx", ".pptx", ".mp4"
    ];

    /// <summary>扩展名 → 允许的 MIME（小写，忽略 charset 等参数）。</summary>
    private static readonly Dictionary<string, string[]> MimeByExtension = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = ["image/png"],
        [".jpg"] = ["image/jpeg"],
        [".jpeg"] = ["image/jpeg"],
        [".gif"] = ["image/gif"],
        [".webp"] = ["image/webp"],
        [".bmp"] = ["image/bmp"],
        [".pdf"] = ["application/pdf"],
        [".txt"] = ["text/plain", "application/octet-stream"],
        [".md"] = ["text/markdown", "text/plain", "application/octet-stream"],
        [".log"] = ["text/plain", "application/octet-stream"],
        [".csv"] = ["text/csv", "text/plain", "application/vnd.ms-excel", "application/octet-stream"],
        [".json"] = ["application/json", "text/plain", "application/octet-stream"],
        [".xml"] = ["application/xml", "text/xml"],
        [".zip"] = ["application/zip", "application/x-zip-compressed"],
        [".xlsx"] = ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
        [".docx"] = ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        [".pptx"] = ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
        [".mp4"] = ["video/mp4"],
    };

    public static string NormalizeContentType(string? contentType)
    {
        var value = (contentType ?? string.Empty).Trim();
        var semicolon = value.IndexOf(';');
        if (semicolon >= 0) value = value[..semicolon].Trim();
        return value.Length == 0 ? "application/octet-stream" : value.ToLowerInvariant();
    }

    /// <summary>仅校验大小（在读取文件内容之前先拦截超大上传）。</summary>
    public void ValidateSize(long length)
    {
        if (length > MaxBytesPerFile)
            throw new DomainException($"附件不能超过 {FormatMb(MaxBytesPerFile)}。", 413);
    }

    /// <summary>校验文件大小 / 扩展名 / 声明 MIME / 图片 magic number，返回用于落库的规范化 Content-Type。</summary>
    public string Validate(string? fileName, string? declaredContentType, ReadOnlySpan<byte> content)
    {
        ValidateSize(content.Length);

        var extension = Path.GetExtension(fileName ?? string.Empty).ToLowerInvariant();
        if (string.IsNullOrEmpty(extension) || !AllowedExtensions.Contains(extension, StringComparer.OrdinalIgnoreCase))
            throw new DomainException($"不支持的附件类型「{(string.IsNullOrEmpty(extension) ? "无扩展名" : extension)}」，仅允许：{string.Join("、", AllowedExtensions)}。", 400);

        var contentType = NormalizeContentType(declaredContentType);
        if (!MimeByExtension.TryGetValue(extension, out var allowedMime) || !allowedMime.Contains(contentType, StringComparer.OrdinalIgnoreCase))
            throw new DomainException($"附件 {extension} 不允许的 Content-Type「{contentType}」。", 400);

        if (IsImageExtension(extension) && !MatchesImageSignature(extension, content))
            throw new DomainException($"附件内容与图片扩展名 {extension} 不匹配。", 400);

        return contentType;
    }

    private static bool IsImageExtension(string extension) =>
        extension is ".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".bmp";

    private static bool MatchesImageSignature(string extension, ReadOnlySpan<byte> content) => extension switch
    {
        ".png" => content.Length >= 8 && content[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }),
        ".jpg" or ".jpeg" => content.Length >= 3 && content[0] == 0xFF && content[1] == 0xD8 && content[2] == 0xFF,
        ".gif" => content.Length >= 6 && (content[..6].SequenceEqual("GIF87a"u8) || content[..6].SequenceEqual("GIF89a"u8)),
        ".webp" => content.Length >= 12 && content[..4].SequenceEqual("RIFF"u8) && content[8..12].SequenceEqual("WEBP"u8),
        ".bmp" => content.Length >= 2 && content[0] == 0x42 && content[1] == 0x4D,
        _ => false
    };

    private static string FormatMb(long bytes)
    {
        var mb = bytes / (1024.0 * 1024.0);
        return mb >= 1 ? $"{mb:0.##} MB" : $"{bytes / 1024.0:0.##} KB";
    }
}
