using AutoMapper;
using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Services;

/// <summary>
/// 工作流 = 看板列。支持增删改列与排序；删列时把问题迁移到第一列，
/// 改列类别时同步刷新 CompletedAtUtc，保证仪表盘“已完成”口径一致。
/// </summary>
public sealed class WorkflowService(AppDbContext db, ProjectAccessService access, IMapper mapper)
{
    public async Task<IReadOnlyList<ColumnDto>> ListAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        return project.Columns
            .OrderBy(column => column.SortOrder)
            .Select(column => mapper.Map<ColumnDto>(column))
            .ToList();
    }

    public async Task<ColumnDto> CreateAsync(
        string projectKey,
        int userId,
        CreateColumnRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
            throw new DomainException("请输入列名称。");

        if (await db.BoardColumns.AnyAsync(
                column => column.ProjectId == project.Id && column.Name == name, cancellationToken))
            throw new DomainException("同名的列已经存在。", StatusCodes.Status409Conflict);

        var maxOrder = await db.BoardColumns
            .Where(column => column.ProjectId == project.Id)
            .MaxAsync(column => (int?)column.SortOrder, cancellationToken) ?? -1;

        var created = new BoardColumn
        {
            ProjectId = project.Id,
            Name = name,
            Category = request.Category ?? ColumnCategory.Todo,
            SortOrder = maxOrder + 1,
            WipLimit = request.WipLimit is > 0 ? request.WipLimit : null
        };

        db.BoardColumns.Add(created);
        await db.SaveChangesAsync(cancellationToken);
        return mapper.Map<ColumnDto>(created);
    }

    public async Task<ColumnDto> UpdateAsync(
        string projectKey,
        int userId,
        int columnId,
        UpdateColumnRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var column = await db.BoardColumns
            .FirstOrDefaultAsync(item => item.Id == columnId && item.ProjectId == project.Id, cancellationToken)
            ?? throw new DomainException("看板列不存在。", StatusCodes.Status404NotFound);

        if (!string.IsNullOrWhiteSpace(request.Name))
        {
            var name = request.Name.Trim();
            if (await db.BoardColumns.AnyAsync(
                    item => item.ProjectId == project.Id && item.Id != columnId && item.Name == name, cancellationToken))
                throw new DomainException("同名的列已经存在。", StatusCodes.Status409Conflict);
            column.Name = name;
        }

        if (request.Category is ColumnCategory category && category != column.Category)
        {
            column.Category = category;
            await SyncCompletionAsync(column.Id, category, cancellationToken);
        }

        column.WipLimit = request.WipLimit is > 0 ? request.WipLimit : null;
        await db.SaveChangesAsync(cancellationToken);
        return mapper.Map<ColumnDto>(column);
    }

    public async Task<IReadOnlyList<ColumnDto>> ReorderAsync(
        string projectKey,
        int userId,
        ReorderColumnsRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var columns = await db.BoardColumns
            .Where(column => column.ProjectId == project.Id)
            .ToListAsync(cancellationToken);

        var orderedIds = request.OrderedIds ?? [];
        if (orderedIds.Count != columns.Count || orderedIds.Any(id => columns.All(column => column.Id != id)))
            throw new DomainException("列排序数据不完整。");

        for (var index = 0; index < orderedIds.Count; index++)
            columns.First(column => column.Id == orderedIds[index]).SortOrder = index;

        await db.SaveChangesAsync(cancellationToken);

        return columns
            .OrderBy(column => column.SortOrder)
            .Select(column => mapper.Map<ColumnDto>(column))
            .ToList();
    }

    public async Task DeleteAsync(string projectKey, int userId, int columnId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Admin, cancellationToken);
        var columns = await db.BoardColumns
            .Where(column => column.ProjectId == project.Id)
            .OrderBy(column => column.SortOrder)
            .ToListAsync(cancellationToken);

        var column = columns.FirstOrDefault(item => item.Id == columnId)
            ?? throw new DomainException("看板列不存在。", StatusCodes.Status404NotFound);

        if (columns.Count <= 1)
            throw new DomainException("项目至少需要保留一列。");

        var fallback = columns.First(item => item.Id != columnId);
        var fallbackIsDone = fallback.Category == ColumnCategory.Done;

        await db.Issues
            .Where(issue => issue.ColumnId == columnId)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(issue => issue.ColumnId, fallback.Id)
                .SetProperty(issue => issue.CompletedAtUtc, fallbackIsDone ? DateTime.UtcNow : null), cancellationToken);

        db.BoardColumns.Remove(column);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task SyncCompletionAsync(int columnId, ColumnCategory category, CancellationToken cancellationToken)
    {
        if (category == ColumnCategory.Done)
        {
            var now = DateTime.UtcNow;
            await db.Issues
                .Where(issue => issue.ColumnId == columnId && issue.CompletedAtUtc == null)
                .ExecuteUpdateAsync(setters => setters.SetProperty(issue => issue.CompletedAtUtc, now), cancellationToken);
            return;
        }

        await db.Issues
            .Where(issue => issue.ColumnId == columnId && issue.CompletedAtUtc != null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(issue => issue.CompletedAtUtc, (DateTime?)null), cancellationToken);
    }
}
