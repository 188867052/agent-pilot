using AgentPilot.Api.Infrastructure;

namespace AgentPilot.Api.Tests;

/// <summary>AP-309：合并后的公共 TextValue.OrNull 行为（原 IssueService / ProjectService / SprintService 三份私有实现）。</summary>
public sealed class TextValueTests
{
    [Theory]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("   ", null)]
    [InlineData("  hello  ", "hello")]
    [InlineData("中文  描述", "中文  描述")]
    public void OrNull_NormalizesBlankAndTrims(string? input, string? expected)
        => Assert.Equal(expected, TextValue.OrNull(input));
}
