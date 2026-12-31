using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Models;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-303：工作流状态字典单一来源契约测试。
/// 期望表与前端 `frontend/src/lib/status-contract.test.ts` 保持同一份契约：
/// 增删或改名状态时，这里与前端契约测试必须同步更新，任何一侧漂移都会在这里失败。
/// </summary>
public sealed class StatusDictionaryTests
{
    /// <summary>契约期望表：类别 / 默认英文列名 / 默认中文名 / 是否计入完成。</summary>
    private static readonly (ColumnCategory Category, string ColumnName, string Label, bool IsDone)[] Expected =
    [
        (ColumnCategory.Draft, "Draft", "草稿", false),
        (ColumnCategory.Todo, "Todo", "待办", false),
        (ColumnCategory.InProgress, "In Progress", "进行中", false),
        (ColumnCategory.WaitingReply, "Waiting Reply", "待回复", false),
        (ColumnCategory.PendingRelease, "Pending Release", "待发布", false),
        (ColumnCategory.Testing, "Testing", "待测试", false),
        (ColumnCategory.PendingReview, "Pending Verification", "待验收", true),
        (ColumnCategory.Closed, "Closed", "已关闭", true),
    ];

    [Fact]
    public void AP303_Dictionary_MatchesContract_InWorkflowOrder()
    {
        Assert.Equal(Expected.Length, StatusDictionary.All.Count);
        for (var index = 0; index < Expected.Length; index++)
        {
            var expected = Expected[index];
            var actual = StatusDictionary.All[index];
            Assert.Equal(expected.Category, actual.Category);
            Assert.Equal(expected.ColumnName, actual.ColumnName);
            Assert.Equal(expected.Label, actual.Label);
            Assert.Equal(expected.IsDone, actual.IsDone);
            Assert.Equal(expected.Category.IsDone(), actual.IsDone);
            Assert.Equal(expected.Label, StatusDictionary.Label(expected.Category));
            Assert.Equal(expected.ColumnName, StatusDictionary.ColumnName(expected.Category));
            Assert.Equal(expected.Label, StatusDictionary.LabelForColumnName(expected.ColumnName));
        }
    }

    [Theory]
    [InlineData("草稿", ColumnCategory.Draft)]
    [InlineData("draft", ColumnCategory.Draft)]
    [InlineData("待办", ColumnCategory.Todo)]
    [InlineData("待处理", ColumnCategory.Todo)]
    [InlineData("To Do", ColumnCategory.Todo)]
    [InlineData("进行中", ColumnCategory.InProgress)]
    [InlineData("处理中", ColumnCategory.InProgress)]
    [InlineData("in progress", ColumnCategory.InProgress)]
    [InlineData("待回复", ColumnCategory.WaitingReply)]
    [InlineData("等待答复", ColumnCategory.WaitingReply)]
    [InlineData("等待回复", ColumnCategory.WaitingReply)]
    [InlineData("待发布", ColumnCategory.PendingRelease)]
    [InlineData("等待发布", ColumnCategory.PendingRelease)]
    [InlineData("待测试", ColumnCategory.Testing)]
    [InlineData("测试中", ColumnCategory.Testing)]
    [InlineData("Testing", ColumnCategory.Testing)]
    [InlineData("待验收", ColumnCategory.PendingReview)]
    [InlineData("已完成", ColumnCategory.PendingReview)]
    [InlineData("Pending Review", ColumnCategory.PendingReview)]
    [InlineData("Done", ColumnCategory.PendingReview)]
    [InlineData("已关闭", ColumnCategory.Closed)]
    [InlineData("关闭", ColumnCategory.Closed)]
    [InlineData("closed", ColumnCategory.Closed)]
    public void AP303_ResolveCategory_RecognizesColumnNamesAndAliases(string input, ColumnCategory expected)
    {
        Assert.Equal(expected, StatusDictionary.ResolveCategory(input));
        Assert.Equal(expected, StatusDictionary.ResolveCategory("  " + input + " "));
    }

    [Fact]
    public void AP303_ResolveCategory_UnknownOrEmpty_ReturnsNull_AndCustomColumnNameKeptAsIs()
    {
        Assert.Null(StatusDictionary.ResolveCategory(null));
        Assert.Null(StatusDictionary.ResolveCategory("  "));
        Assert.Null(StatusDictionary.ResolveCategory("QA 验证"));
        Assert.Equal("QA 验证", StatusDictionary.LabelForColumnName("QA 验证"));
        Assert.Equal("未知", StatusDictionary.LabelOf(null));
        Assert.Equal("进行中", StatusDictionary.LabelOf(ColumnCategory.InProgress));
    }

    [Fact]
    public void AP303_MatchColumn_ExactNameThenAliasCategory_SharedByMcpAndLocalTasks()
    {
        var columns = new List<ColumnDto>
        {
            new(1, "Draft", ColumnCategory.Draft, 0, null),
            new(2, "Todo", ColumnCategory.Todo, 1, null),
            new(3, "进行中", ColumnCategory.InProgress, 2, null),
            new(4, "待回复", ColumnCategory.WaitingReply, 3, null),
            new(5, "待发布", ColumnCategory.PendingRelease, 4, null),
            new(6, "待测试", ColumnCategory.Testing, 5, null),
            new(7, "待验收", ColumnCategory.PendingReview, 6, null),
            new(8, "已关闭", ColumnCategory.Closed, 7, null),
        };

        Assert.Equal(3, StatusDictionary.MatchColumn(columns, "进行中", item => item.Name, item => item.Category)!.Id);
        Assert.Equal(3, StatusDictionary.MatchColumn(columns, "in progress", item => item.Name, item => item.Category)!.Id);
        Assert.Equal(6, StatusDictionary.MatchColumn(columns, "待测试", item => item.Name, item => item.Category)!.Id);
        Assert.Equal(6, StatusDictionary.MatchColumn(columns, "Testing", item => item.Name, item => item.Category)!.Id);
        Assert.Equal(7, StatusDictionary.MatchColumn(columns, "Pending Review", item => item.Name, item => item.Category)!.Id);
        Assert.Equal(8, StatusDictionary.MatchColumn(columns, "closed", item => item.Name, item => item.Category)!.Id);
        Assert.Null(StatusDictionary.MatchColumn(columns, "QA 验证", item => item.Name, item => item.Category));
        Assert.Null(StatusDictionary.MatchColumn(columns, " ", item => item.Name, item => item.Category));
    }

    [Fact]
    public void AP303_StatusDictionaryEndpoint_ReturnsSameContract()
    {
        var controller = new StatusDictionaryController();
        var result = Assert.IsType<OkObjectResult>(controller.GetAll().Result);
        var items = Assert.IsAssignableFrom<IReadOnlyList<StatusDictionaryItemDto>>(result.Value);
        Assert.Equal(Expected.Length, items.Count);
        for (var index = 0; index < Expected.Length; index++)
        {
            Assert.Equal(Expected[index].Category.ToString(), items[index].Category);
            Assert.Equal(Expected[index].ColumnName, items[index].ColumnName);
            Assert.Equal(Expected[index].Label, items[index].Label);
            Assert.Equal(Expected[index].IsDone, items[index].IsDone);
            Assert.Contains(Expected[index].Label, items[index].Aliases);
        }
    }
}
