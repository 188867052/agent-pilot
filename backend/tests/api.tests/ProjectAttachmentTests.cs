using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using JiraLite.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Tests;

/// <summary>JIRA-50: 项目级附件的上传、列表、下载与删除权限。</summary>
public sealed class ProjectAttachmentTests
{
    private static IFormFile FormFile(string name, byte[] content)
        => new FormFile(new MemoryStream(content), 0, content.Length, "file", name)
        {
            Headers = new HeaderDictionary(),
            ContentType = "text/plain"
        };

    [Fact]
    public async Task Upload_List_Download_RoundTrip()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new ProjectAttachmentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var uploaded = await service.UploadAsync("DEMO", adminId, FormFile("需求说明.txt", "项目需求"u8.ToArray()), CancellationToken.None);
        Assert.Equal("需求说明.txt", uploaded.FileName);
        Assert.Equal("项目需求"u8.ToArray().Length, uploaded.SizeBytes);

        var list = await service.ListAsync("DEMO", adminId, CancellationToken.None);
        Assert.Contains(list, item => item.Id == uploaded.Id && item.FileName == "需求说明.txt");

        var (content, contentType, fileName) = await service.DownloadAsync(uploaded.Id, adminId, CancellationToken.None);
        Assert.Equal("项目需求"u8.ToArray(), content);
        Assert.Equal("text/plain", contentType);
        Assert.Equal("需求说明.txt", fileName);
    }

    [Fact]
    public async Task Upload_RejectsViewer_AndOversize()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new ProjectAttachmentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var viewerId = await TestSeed.UserIdAsync(context, TestSeed.KaiEmail);
        var projectId = await TestSeed.ProjectIdAsync(context, "DEMO");

        var membership = await context.ProjectMembers.SingleAsync(item =>
            item.ProjectId == projectId && item.UserId == viewerId);
        membership.Role = ProjectRole.Viewer;
        await context.SaveChangesAsync();

        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            service.UploadAsync("DEMO", viewerId, FormFile("a.txt", "x"u8.ToArray()), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);

        var oversize = await Assert.ThrowsAsync<DomainException>(() =>
            service.UploadAsync("DEMO", adminId, FormFile("big.bin", new byte[ProjectAttachmentService.MaxAttachmentBytes + 1]), CancellationToken.None));
        Assert.Contains("10 MB", oversize.Message);
    }

    [Fact]
    public async Task Delete_AllowsOwnerOrAdmin_AndForbidsOtherMember()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new ProjectAttachmentService(context, access, TestDatabase.CreateMapper());
        var leoId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var sofiaId = await TestSeed.UserIdAsync(context, TestSeed.SofiaEmail);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var uploaded = await service.UploadAsync("DEMO", leoId, FormFile("notes.txt", "hello"u8.ToArray()), CancellationToken.None);

        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            service.DeleteAsync(uploaded.Id, sofiaId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);
        Assert.True(await context.ProjectAttachments.AnyAsync(item => item.Id == uploaded.Id));

        await service.DeleteAsync(uploaded.Id, adminId, CancellationToken.None);
        Assert.False(await context.ProjectAttachments.AnyAsync(item => item.Id == uploaded.Id));
    }
}
