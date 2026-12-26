using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

public partial class Program
{
    /// <summary>启动前初始化：连接性检查 + 脚本式迁移（Tables / Schema 对齐 / Seeds / once）。</summary>
    private static async Task InitializeAsync(WebApplication app, IConfiguration configuration)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        await db.Database.OpenConnectionAsync();
        Console.WriteLine($"[mssql] database={db.Database.GetDbConnection().Database}");
        await db.Database.CloseConnectionAsync();

        await MigrationRunner.ApplyAsync(
            db.Database.GetDbConnection(),
            Path.Combine(AppContext.BaseDirectory, "Migrations"),
            configuration["Release:Ref"]);
    }
}
