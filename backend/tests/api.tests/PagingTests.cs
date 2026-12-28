using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

/// <summary>AP-277：分页参数归一化公共实现（Paging）的单元测试。</summary>
public sealed class PagingTests
{
    [Theory]
    [InlineData(0, 20, 1, 20)]
    [InlineData(-5, 20, 1, 20)]
    [InlineData(3, 20, 3, 20)]
    [InlineData(2, 0, 2, 1)]
    [InlineData(2, -1, 2, 1)]
    [InlineData(2, 500, 2, 100)]
    public void Normalize_ClampsPageAndPageSize(int page, int pageSize, int expectedPage, int expectedSize)
    {
        var (current, size) = Paging.Normalize(page, pageSize);
        Assert.Equal(expectedPage, current);
        Assert.Equal(expectedSize, size);
    }

    [Fact]
    public void Normalize_RespectsCustomMaxPageSize()
    {
        var (current, size) = Paging.Normalize(0, 999, 200);
        Assert.Equal(1, current);
        Assert.Equal(200, size);
    }

    [Theory]
    [InlineData(0, 0, 20, 100, 1, 20)]
    [InlineData(2, 0, 20, 100, 2, 20)]
    [InlineData(2, 150, 20, 100, 2, 100)]
    [InlineData(2, 35, 20, 100, 2, 35)]
    public void NormalizeOrDefault_UsesDefaultWhenPageSizeMissing(
        int page, int pageSize, int defaultSize, int maxSize, int expectedPage, int expectedSize)
    {
        var (current, size) = Paging.NormalizeOrDefault(page, pageSize, defaultSize, maxSize);
        Assert.Equal(expectedPage, current);
        Assert.Equal(expectedSize, size);
    }

    [Theory]
    [InlineData(0, 20, 1)]
    [InlineData(1, 20, 1)]
    [InlineData(20, 20, 1)]
    [InlineData(21, 20, 2)]
    [InlineData(100, 10, 10)]
    public void TotalPages_IsAtLeastOne(int total, int pageSize, int expected)
    {
        Assert.Equal(expected, Paging.TotalPages(total, pageSize));
    }

    [Theory]
    [InlineData(1, 20, 0)]
    [InlineData(2, 20, 20)]
    [InlineData(3, 10, 20)]
    [InlineData(0, 20, 0)]
    public void Skip_IsZeroBasedOffset(int page, int pageSize, int expected)
    {
        Assert.Equal(expected, Paging.Skip(page, pageSize));
    }
}
