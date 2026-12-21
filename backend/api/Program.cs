using System.Text;

public partial class Program
{
    private static async Task Main(string[] args)
    {
        // 前端产物由 csproj 复制到输出目录的 wwwroot；显式指定并确保目录存在，
        // 避免静态资源加载器在目录缺失时抛 DirectoryNotFoundException。
        var webRoot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        Directory.CreateDirectory(webRoot);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            WebRootPath = webRoot
        });

        ValidateJwtKey(builder.Configuration);
        ConfigureServices(builder);

        var app = builder.Build();

        ConfigurePipeline(app);
        await InitializeAsync(app, builder.Configuration);

        app.Run();
    }

    private static void ValidateJwtKey(IConfiguration configuration)
    {
        var jwtKey = configuration["Jwt:Key"]
            ?? throw new InvalidOperationException("Configure Jwt:Key before starting the API.");
        if (Encoding.UTF8.GetByteCount(jwtKey) < 32)
            throw new InvalidOperationException("Jwt:Key must be at least 32 bytes.");
    }
}
