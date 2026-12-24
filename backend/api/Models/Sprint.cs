namespace AgentPilot.Api.Models;

public sealed class Sprint
{
    public int Id { get; set; }

    public int ProjectId { get; set; }
    public Project? Project { get; set; }

    public required string Name { get; set; }
    public string? Goal { get; set; }
    public SprintState State { get; set; }

    public DateTime? StartDate { get; set; }
    public DateTime? EndDate { get; set; }
    public DateTime CreatedAtUtc { get; set; }

    public List<Issue> Issues { get; set; } = [];
}
