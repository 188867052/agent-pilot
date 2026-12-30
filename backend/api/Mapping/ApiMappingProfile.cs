using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Mapping;

/// <summary>实体到 DTO 的映射集中配置，避免在 Controller 里散落 new Dto(...)。</summary>
public sealed class ApiMappingProfile : Profile
{
    public ApiMappingProfile()
    {
        CreateMap<User, UserDto>();
        CreateMap<BoardColumn, ColumnDto>();
        CreateMap<Comment, CommentDto>();
        CreateMap<AgentCommentRead, AgentCommentReadDto>();
        CreateMap<Attachment, AttachmentDto>();

        // 详情只在 Include 之后的内存对象上映射，Key 等派生字段可以自由取值。
        CreateMap<Issue, IssueDetailDto>()
            .ForCtorParam(nameof(IssueDetailDto.Key),
                options => options.MapFrom(issue => issue.Project!.Key + "-" + issue.Number))
            .ForCtorParam(nameof(IssueDetailDto.ProjectKey),
                options => options.MapFrom(issue => issue.Project!.Key))
            .ForCtorParam(nameof(IssueDetailDto.ProjectName),
                options => options.MapFrom(issue => issue.Project!.Name))
            .ForCtorParam(nameof(IssueDetailDto.SprintName),
                options => options.MapFrom(issue => issue.Sprint == null ? null : issue.Sprint.Name))
            .ForCtorParam(nameof(IssueDetailDto.Comments),
                options => options.MapFrom(issue => issue.Comments.OrderBy(comment => comment.CreatedAtUtc)))
            .ForCtorParam(nameof(IssueDetailDto.Attachments),
                options => options.MapFrom(issue => issue.Attachments.OrderBy(attachment => attachment.CreatedAtUtc)));
    }
}
