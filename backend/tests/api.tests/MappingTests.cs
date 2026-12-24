using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Mapping;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class MappingTests
{
    [Fact]
    public void Profile_HasNoUnmappedMembers()
    {
        var mapper = TestDatabase.CreateMapper();
        mapper.ConfigurationProvider.AssertConfigurationIsValid();
    }

    [Fact]
    public async Task IssueDetail_MapsDerivedFieldsAndChildren()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var issue = await context.Issues
            .Include(item => item.Project)
            .Include(item => item.Column)
            .Include(item => item.Sprint)
            .Include(item => item.Assignee)
            .Include(item => item.Reporter)
            .Include(item => item.Comments).ThenInclude(comment => comment.Author)
            .Include(item => item.Attachments).ThenInclude(attachment => attachment.Uploader)
            .SingleAsync(item => item.Number == 7 && item.Project!.Key == "DEMO");

        var dto = TestDatabase.CreateMapper().Map<IssueDetailDto>(issue);

        Assert.Equal("DEMO-7", dto.Key);
        Assert.Equal("DEMO", dto.ProjectKey);
        Assert.Equal("In Progress", dto.Column.Name);
        Assert.Equal("Sprint 2 · 看板体验", dto.SprintName);
        Assert.Equal("Sofia Rossi", dto.Assignee!.DisplayName);
        Assert.NotEmpty(dto.Comments);
        Assert.Single(dto.Attachments);
    }
}
