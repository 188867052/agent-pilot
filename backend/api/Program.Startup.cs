using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

public partial class Program
{
    /// <summary>启动前初始化：SQLite PRAGMA + 脚本式迁移（Tables / Schema 对齐 / Seeds / once）。</summary>
    private static async Task InitializeAsync(WebApplication app, IConfiguration configuration)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        // WAL 是库级持久设置：读写可以并发，避免写接口阻塞看板查询。
        var journalMode = await SqlitePragmas.EnableWalAsync(db);
        Console.WriteLine($"[sqlite] journal_mode={journalMode}");

        await MigrationRunner.ApplyAsync(
            db.Database.GetDbConnection(),
            Path.Combine(AppContext.BaseDirectory, "Migrations"),
            configuration["Release:Ref"]);
    }
}
