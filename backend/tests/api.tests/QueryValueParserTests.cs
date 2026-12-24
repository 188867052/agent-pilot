using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Tests;

public sealed class QueryValueParserTests
{
    [Fact]
    public void ParseEnumList_IgnoresInvalidAndCaseInsensitive()
    {
        var parsed = QueryValueParser.ParseEnumList<IssueType>(" task, STORY ,invalid, ");
        Assert.Equal(2, parsed.Count);
        Assert.Contains(IssueType.Task, parsed);
        Assert.Contains(IssueType.Story, parsed);
    }

    [Fact]
    public void ParseIdList_IgnoresInvalidAndDuplicates()
    {
        var parsed = QueryValueParser.ParseIdList("1, 2, abc, 1 ,-3");
        Assert.Equal(new[] { -3, 1, 2 }, parsed.OrderBy(x => x));
    }

    [Fact]
    public void Parse_ReturnsEmptyForBlankInput()
    {
        Assert.Empty(QueryValueParser.ParseEnumList<IssueType>(null));
        Assert.Empty(QueryValueParser.ParseIdList("  ,  "));
    }
}
