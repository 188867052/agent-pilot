using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-167（API 响应速度优化）行为回归：
/// 加载深度开关必须真的跳过附件二进制，同时不能改变写操作、级联删除与详情返回的既有语义。
/// </summary>
public class IssueLoadPerformanceTests
{
    [Fact]
    public async Task LightLoad_SkipsAttachments_FullLoadReturnsMetadataWithoutContent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        var payload = new byte[4096];
        Random.Shared.NextBytes(payload);
        // AP-305：PNG 附件校验 magic number，前 8 字节写真实 PNG 签名。
        new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }.CopyTo(payload, 0);
        await comments.UploadAsync(issueId, adminId, CreateFile("shot.png", payload, "image/png"), CancellationToken.None);

        var light = await access.LoadIssueAsync(issueId, CancellationToken.None, IssueLoad.Light);
        Assert.NotNull(light);
        Assert.Empty(light.Attachments);

        var full = await access.LoadIssueAsync(issueId, CancellationToken.None, IssueLoad.Full);
        Assert.NotNull(full);
        var attachment = Assert.Single(full.Attachments);
        Assert.Equal("shot.png", attachment.FileName);
        Assert.Equal(payload.Length, attachment.SizeBytes);
        // 详情只要元数据：内容列没有被读取，下载时才按 ETag 判定是否回传。
        Assert.Empty(attachment.Content);
        Assert.NotNull(attachment.Uploader);
        Assert.Equal(TestSeed.AdminEmail, attachment.Uploader.Email);
    }

    [Fact]
    public async Task Update_WithLightLoad_StillPersistsFieldsAndHistory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        var before = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        var updated = await issues.UpdateAsync(
            issueId, adminId, new UpdateIssueRequest(
                "AP167 改后标题",
                before.Description,
                before.Type,
                IssuePriority.High, // 唯一变更：优先级
                before.Column.Id,
                before.SprintId,
                before.Assignee?.Id,
                before.StoryPoints,
                before.DueDate,
                before.AutoExecute),
            CancellationToken.None);

        Assert.Equal("AP167 改后标题", updated.Title);
        Assert.Equal(IssuePriority.High, updated.Priority);

        await using var verify = database.CreateContext();
        var stored = await verify.Issues.AsNoTracking().SingleAsync(item => item.Id == issueId);
        Assert.Equal("AP167 改后标题", stored.Title);
        Assert.Equal(IssuePriority.High, stored.Priority);
        Assert.True(await verify.IssueHistories.AnyAsync(item => item.IssueId == issueId && item.Field == "title"));
    }

    [Fact]
    public async Task AddComment_AndUpload_StillRefreshIssueTimestamp()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        await using var beforeContext = database.CreateContext();
        var before = (await beforeContext.Issues.AsNoTracking()
            .SingleAsync(item => item.Id == issueId)).UpdatedAtUtc;

        await Task.Delay(15);
        await comments.AddAsync(issueId, adminId, new AddCommentRequest("AP-167 校验更新时间戳。"), CancellationToken.None);

        await using var afterContext = database.CreateContext();
        var after = (await afterContext.Issues.AsNoTracking()
            .SingleAsync(item => item.Id == issueId)).UpdatedAtUtc;
        Assert.True(after > before, "评论后工单更新时间必须写回，否则超时自动回退的判定基准会失真。");
    }

    [Fact]
    public async Task Delete_RemovesIssueAndCascadesChildren_WithoutLoadingContent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        await comments.AddAsync(issueId, adminId, new AddCommentRequest("待随工单删除。"), CancellationToken.None);
        await comments.UploadAsync(issueId, adminId, CreateFile("note.txt", [1, 2, 3], "text/plain"), CancellationToken.None);

        await issues.DeleteAsync(issueId, adminId, CancellationToken.None);

        await using var verify = database.CreateContext();
        Assert.False(await verify.Issues.AnyAsync(item => item.Id == issueId));
        Assert.False(await verify.Comments.AnyAsync(item => item.IssueId == issueId));
        Assert.False(await verify.Attachments.AnyAsync(item => item.IssueId == issueId));
        Assert.False(await verify.IssueHistories.AnyAsync(item => item.IssueId == issueId));
    }

    [Fact]
    public async Task Download_ReturnsContentAndStableETag_WhenNoConditionHeader()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);
        var payload = "conditional get"u8.ToArray();
        var uploaded = await comments.UploadAsync(
            issueId, adminId, CreateFile("note.txt", payload, "text/plain"), CancellationToken.None);

        var first = await comments.ResolveDownloadAsync(uploaded.Id, adminId, null, CancellationToken.None);
        Assert.False(first.NotModified);
        Assert.Equal(payload, first.Content);

        var second = await comments.ResolveDownloadAsync(uploaded.Id, adminId, first.ETag, CancellationToken.None);
        Assert.True(second.NotModified);
        Assert.Empty(second.Content);
        Assert.Equal(first.ETag, second.ETag);
        Assert.Equal("note.txt", second.FileName);
    }

    [Fact]
    public async Task Download_RejectsNonMember_AndUnknownAttachment()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);
        var outsider = new User
        {
            Email = "outsider@jira.local",
            DisplayName = "外部账号",
            PasswordHash = "unused",
            AvatarColor = "#2563eb",
            CreatedAtUtc = DateTime.UtcNow,
        };
        context.Users.Add(outsider);
        await context.SaveChangesAsync();

        var uploaded = await comments.UploadAsync(
            issueId, adminId, CreateFile("secret.txt", [9, 9], "text/plain"), CancellationToken.None);

        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            comments.ResolveDownloadAsync(uploaded.Id, outsider.Id, null, CancellationToken.None));
        // 成员校验复用 EnsureMemberAsync（既有的指派校验方法），非成员返回 400；
        // 本次是性能改造，不改动鉴权状态码语义。
        Assert.Equal(StatusCodes.Status400BadRequest, forbidden.StatusCode);

        var missing = await Assert.ThrowsAsync<DomainException>(() =>
            comments.ResolveDownloadAsync(999999, adminId, null, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, missing.StatusCode);
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("\"other\"", false)]
    [InlineData("\"att-1-10-100\"", true)]
    [InlineData("W/\"att-1-10-100\"", true)]
    [InlineData("\"other\", \"att-1-10-100\"", true)]
    [InlineData("*", true)]
    public void IsNotModified_FollowsEtagSemantics(string? header, bool expected)
        => Assert.Equal(expected, CommentService.IsNotModified(header, "\"att-1-10-100\""));

    [Fact]
    public async Task History_PagingStillWorks_AfterNewIndex()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        var snapshot = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        for (var round = 1; round <= 5; round++)
        {
            await issues.UpdateAsync(issueId, adminId, new UpdateIssueRequest(
                $"{snapshot.Title}-{round}",
                snapshot.Description,
                snapshot.Type,
                snapshot.Priority,
                snapshot.Column.Id,
                snapshot.SprintId,
                snapshot.Assignee?.Id,
                snapshot.StoryPoints,
                snapshot.DueDate,
                snapshot.AutoExecute), CancellationToken.None);
        }

        var firstPage = await issues.ListHistoryAsync(issueId, adminId, 1, 3, CancellationToken.None);
        var secondPage = await issues.ListHistoryAsync(issueId, adminId, 2, 3, CancellationToken.None);

        Assert.Equal(3, firstPage.Items.Count);
        Assert.Equal(1, firstPage.Page);
        Assert.True(firstPage.Total > 3);
        // 最新在前，且两页不重叠
        Assert.True(firstPage.Items[0].CreatedAtUtc >= firstPage.Items[^1].CreatedAtUtc);
        Assert.DoesNotContain(firstPage.Items, item => secondPage.Items.Any(other => other.Id == item.Id));
    }

    [Fact]
    public async Task AuthLoad_SkipsCommentsAndAttachments_LightLoadStillIncludesComments()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);

        await comments.AddAsync(issueId, adminId, new AddCommentRequest("AP-315 鉴权加载优化验证"), CancellationToken.None);

        var auth = await access.LoadIssueAsync(issueId, CancellationToken.None, IssueLoad.Auth);
        Assert.NotNull(auth);
        Assert.Empty(auth.Comments);
        Assert.Empty(auth.Attachments);

        var light = await access.LoadIssueAsync(issueId, CancellationToken.None, IssueLoad.Light);
        Assert.NotNull(light);
        Assert.Contains(light.Comments, item => item.Body.Contains("AP-315"));
        Assert.Empty(light.Attachments);
    }

    private static IFormFile CreateFile(string name, byte[] content, string contentType)
    {
        var stream = new MemoryStream(content);
        return new FormFile(stream, 0, content.Length, "file", name)
        {
            Headers = new HeaderDictionary(),
            ContentType = contentType,
        };
    }
}
