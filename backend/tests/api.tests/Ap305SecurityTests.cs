using System.Security.Claims;
using System.Text;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>AP-305：附件上传限制、MCP 限流配额、写入侧富文本白名单清洗与服务端长度上限。</summary>
public sealed class Ap305SecurityTests
{
    private static readonly byte[] PngSignature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    private static IFormFile CreateFile(string fileName, byte[] content, string contentType)
    {
        var stream = new MemoryStream(content);
        return new FormFile(stream, 0, content.Length, "file", fileName)
        {
            Headers = new HeaderDictionary(),
            ContentType = contentType
        };
    }

    private static byte[] ValidPng(int size = 64)
    {
        var bytes = new byte[Math.Max(size, PngSignature.Length)];
        PngSignature.CopyTo(bytes, 0);
        return bytes;
    }

    // ---------------- 富文本白名单清洗 ----------------

    [Fact]
    public void AP305_RichTextSanitizer_KeepsWhitelistTags_AndPlainTextUnchanged()
    {
        const string html = "<p>hello <strong>world</strong><br><a href=\"https://example.com/a?x=1\">link</a></p><ul><li>1</li></ul>";
        Assert.Equal(html, RichTextSanitizer.Sanitize(html));

        // 纯文本（含裸尖括号、三行格式、行内代码）原样保留，不被当作 HTML。
        const string plain = "- **PR**：https://github.com/188867052/agent-pilot/pull/1\n- 部署：a<b 且 c>d\n- `AP-303`";
        Assert.Equal(plain, RichTextSanitizer.Sanitize(plain));
        Assert.Equal("", RichTextSanitizer.Sanitize("   "));
    }

    [Fact]
    public void AP305_RichTextSanitizer_RemovesDangerousBlocks_Attributes_AndUnknownTags()
    {
        Assert.Equal("<p>ok</p>", RichTextSanitizer.Sanitize("<p>ok</p><script>alert(1)</script>"));
        Assert.Equal("", RichTextSanitizer.Sanitize("<style>body{display:none}</style>"));
        Assert.Equal("", RichTextSanitizer.Sanitize("<iframe src=\"https://evil\"></iframe>"));
        Assert.Equal("<p>hi there</p>", RichTextSanitizer.Sanitize("<p onclick=\"alert(1)\">hi <span style=\"color:red\">there</span></p>"));
        Assert.Equal("<a>x</a>", RichTextSanitizer.Sanitize("<a href=\"javascript:alert(1)\" onmouseover=\"x\">x</a>"));
        Assert.Equal("<a href=\"https://example.com\">ok</a>", RichTextSanitizer.Sanitize("<a href=\"https://example.com\" target=\"_blank\">ok</a>"));
        Assert.Equal("", RichTextSanitizer.Sanitize("<p>x</p><!-- secret -->").Replace("<p>x</p>", ""));
        Assert.Equal("<p>x</p>", RichTextSanitizer.Sanitize("<p>x</p><!-- secret -->"));
    }

    [Fact]
    public void AP305_RichTextSanitizer_ImageSrc_OnlyAllowsAttachmentDownload_WithoutToken()
    {
        Assert.Equal(
            "<p><img src=\"/api/attachments/123/download\" alt=\"证据图\"></p>",
            RichTextSanitizer.Sanitize("<p><img src=\"/api/attachments/123/download?token=secret\" alt=\"证据图\" onerror=\"alert(1)\"></p>"));
        Assert.Equal("<p>x</p>", RichTextSanitizer.Sanitize("<p><img src=\"https://evil.example/track.png\">x</p>"));
        Assert.Equal("<img src=\"/api/attachments/9/download\">", RichTextSanitizer.Sanitize("<img src=\"/api/attachments/9/download\">"));
    }

    [Fact]
    public void AP305_RichTextSanitizer_RejectsOverlongDescriptionAndComment()
    {
        var description = new string('长', RichTextSanitizer.MaxDescriptionLength + 1);
        var error = Assert.Throws<DomainException>(() => RichTextSanitizer.SanitizeDescription(description));
        Assert.Equal(StatusCodes.Status400BadRequest, error.StatusCode);
        Assert.Contains("8000", error.Message);

        var comment = new string('评', RichTextSanitizer.MaxCommentLength + 1);
        var commentError = Assert.Throws<DomainException>(() => RichTextSanitizer.SanitizeComment(comment));
        Assert.Equal(StatusCodes.Status400BadRequest, commentError.StatusCode);
        Assert.Contains("4000", commentError.Message);
    }

    [Fact]
    public async Task AP305_CommentService_StoresSanitizedBody_AndRejectsOverlongBody()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestAdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        var stored = await comments.AddAsync(
            issueId, adminId,
            new AddCommentRequest("<p onclick=\"x\">安全 <b>内容</b></p><script>alert(1)</script>"),
            CancellationToken.None);
        Assert.Equal("<p>安全 <b>内容</b></p>", stored.Body);
        var row = await context.Comments.AsNoTracking().SingleAsync(item => item.Id == stored.Id);
        Assert.Equal("<p>安全 <b>内容</b></p>", row.Body);

        var updated = await comments.UpdateAsync(stored.Id, adminId, new UpdateCommentRequest("<p>改后 <i>内容</i></p>"), CancellationToken.None);
        Assert.Equal("<p>改后 <i>内容</i></p>", updated.Body);

        await Assert.ThrowsAsync<DomainException>(() => comments.AddAsync(
            issueId, adminId, new AddCommentRequest(new string('a', RichTextSanitizer.MaxCommentLength + 1)), CancellationToken.None));
    }

    private const string TestAdminEmail = "admin@jira.local";

    // ---------------- 附件上传限制 ----------------

    [Fact]
    public async Task AP305_Upload_Validates_Size_Extension_Mime_AndImageMagic()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var policy = new AttachmentPolicy { MaxBytesPerFile = 1024 };
        var comments = new CommentService(context, access, TestDatabase.CreateMapper(), null, policy);
        var adminId = await TestSeed.UserIdAsync(context, TestAdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        // 合法 PNG：按 magic number 校验通过。
        var uploaded = await comments.UploadAsync(issueId, adminId, CreateFile("shot.png", ValidPng(), "image/png"), CancellationToken.None);
        Assert.Equal("image/png", uploaded.ContentType);

        // 伪装成 PNG 的文本 → 400（图片 magic number 不匹配）。
        var fake = await Assert.ThrowsAsync<DomainException>(() =>
            comments.UploadAsync(issueId, adminId, CreateFile("fake.png", Encoding.UTF8.GetBytes("not png"), "image/png"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, fake.StatusCode);
        Assert.Contains("不匹配", fake.Message);

        // 扩展名不在白名单 → 400。
        var exe = await Assert.ThrowsAsync<DomainException>(() =>
            comments.UploadAsync(issueId, adminId, CreateFile("run.exe", [1, 2, 3], "application/octet-stream"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, exe.StatusCode);
        Assert.Contains("不支持的附件类型", exe.Message);

        // 声明 MIME 与扩展名不匹配 → 400。
        var mime = await Assert.ThrowsAsync<DomainException>(() =>
            comments.UploadAsync(issueId, adminId, CreateFile("shot.png", ValidPng(), "text/plain"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, mime.StatusCode);
        Assert.Contains("Content-Type", mime.Message);

        // 超过单文件大小上限 → 413，消息明确给出上限。
        var oversized = await Assert.ThrowsAsync<DomainException>(() =>
            comments.UploadAsync(issueId, adminId, CreateFile("shot.png", ValidPng(2048), "image/png"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, oversized.StatusCode);
        Assert.Contains("1 KB", oversized.Message);

        Assert.True(AttachmentPolicy.DefaultMaxRequestBytes > AttachmentPolicy.DefaultMaxBytesPerFile);
    }

    // ---------------- MCP 限流 ----------------

    private sealed class FakeTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public void AP305_McpRateLimiter_PerMinuteQuota_ResetsNextWindow()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 29, 8, 0, 5, TimeSpan.Zero));
        var limiter = new McpRateLimiter(permitPerMinute: 2, maxConcurrent: 10, time);

        var first = limiter.TryAcquire(7);
        var second = limiter.TryAcquire(7);
        var third = limiter.TryAcquire(7);
        Assert.True(first.Allowed);
        Assert.True(second.Allowed);
        Assert.False(third.Allowed);
        Assert.Equal("rate", third.Reason);
        Assert.Equal(2, third.Limit);
        Assert.True(third.RetryAfterSeconds is >= 1 and <= 60);
        // 其他用户不受影响。
        Assert.True(limiter.TryAcquire(8).Allowed);

        // 下一分钟窗口重置。
        time.Now = time.Now.AddSeconds(60);
        Assert.True(limiter.TryAcquire(7).Allowed);
    }

    [Fact]
    public void AP305_McpRateLimiter_ConcurrencyCap_ReleasesAfterCompletion()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 29, 8, 0, 0, TimeSpan.Zero));
        var limiter = new McpRateLimiter(permitPerMinute: 100, maxConcurrent: 2, time);

        Assert.True(limiter.TryAcquire(1).Allowed);
        Assert.True(limiter.TryAcquire(1).Allowed);
        var third = limiter.TryAcquire(1);
        Assert.False(third.Allowed);
        Assert.Equal("concurrency", third.Reason);
        Assert.Equal(2, third.Limit);

        limiter.Release(1);
        Assert.True(limiter.TryAcquire(1).Allowed);
    }

    [Fact]
    public async Task AP305_McpController_Returns429WithRetryAfter_WhenQuotaExceeded()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 12, 29, 8, 0, 10, TimeSpan.Zero));
        var limiter = new McpRateLimiter(permitPerMinute: 1, maxConcurrent: 4, time);
        Assert.True(limiter.TryAcquire(42).Allowed);
        limiter.Release(42);

        var controller = new McpController(null!, limiter, NullLogger<McpController>.Instance);
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "42")], "test"))
        };
        httpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes("{}"));
        controller.ControllerContext = new ControllerContext { HttpContext = httpContext };

        var result = Assert.IsType<JsonResult>(await controller.Post(CancellationToken.None));
        Assert.Equal(StatusCodes.Status429TooManyRequests, result.StatusCode);
        // 08:00:10 触发限流，距下一分钟窗口还剩 50 秒。
        Assert.Equal("50", httpContext.Response.Headers.RetryAfter.ToString());
        var payload = System.Text.Json.JsonSerializer.Serialize(result.Value);
        Assert.Contains("mcp_rate_limited", payload);

        // 窗口重置后恢复正常处理（空请求体返回 JSON-RPC Parse error 200，而非 429）。
        time.Now = time.Now.AddSeconds(60);
        httpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(""));
        var next = await controller.Post(CancellationToken.None);
        Assert.NotEqual(StatusCodes.Status429TooManyRequests, (next as JsonResult)?.StatusCode);
    }
}
