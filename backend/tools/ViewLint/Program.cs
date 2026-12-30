using SharedKit.Data;

// AP-317：视图脚本发布前 lint（规则与启动时 ViewRunner 共用 SharedKit.ViewValidator）。
// 用法：dotnet run --project backend/tools/ViewLint -- [Views 目录 ...]
// 有任何错误输出到 stderr 并返回非 0，deploy 脚本据此中止发布。
var roots = args.Length > 0
    ? args
    : [Path.Combine("backend", "api", "Migrations", "Views")];

var failed = false;
foreach (var root in roots)
{
    var result = ViewValidator.ValidateDirectory(root);
    foreach (var error in result.Errors)
    {
        Console.Error.WriteLine($"[view-lint] {error}");
        failed = true;
    }
    if (result.IsValid)
    {
        Console.WriteLine($"[view-lint] {result.Scripts.Count} view script(s) OK: {root}");
        foreach (var script in result.Scripts)
            Console.WriteLine($"[view-lint]   - [dbo].[{script.ViewName}]");
    }
}
return failed ? 1 : 0;
