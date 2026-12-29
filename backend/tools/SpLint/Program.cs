using SharedKit.Data;

// AP-296：存储过程脚本发布前 lint（规则与启动时 StoredProcedureRunner 共用 SharedKit.StoredProcedureValidator）。
// 用法：dotnet run --project backend/tools/SpLint -- [StoredProcedures 目录 ...]
// 有任何错误输出到 stderr 并返回非 0，deploy 脚本据此中止发布。
var roots = args.Length > 0
    ? args
    : [Path.Combine("backend", "api", "Migrations", "StoredProcedures")];

var failed = false;
foreach (var root in roots)
{
    var result = StoredProcedureValidator.ValidateDirectory(root);
    foreach (var error in result.Errors)
    {
        Console.Error.WriteLine($"[sp-lint] {error}");
        failed = true;
    }
    if (result.IsValid)
    {
        Console.WriteLine($"[sp-lint] {result.Scripts.Count} stored procedure script(s) OK: {root}");
        foreach (var script in result.Scripts)
            Console.WriteLine($"[sp-lint]   - {script.FileName} -> [dbo].[{script.ProcedureName}]");
    }
}
return failed ? 1 : 0;
