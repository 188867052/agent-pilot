# 后端 C# 代码规范与构建门禁（AP-370）

后端 C# 项目遵循 Microsoft .NET 官方最佳实践，规范检查在 `dotnet build` / `dotnet publish` 时自动强制执行；**任何违规直接产生 build error**，不会悄悄放过。

## 配置入口

| 文件 | 作用 |
| --- | --- |
| `backend/Directory.Build.props` | 对 `backend/` 下全部 C# 项目启用 Roslyn 分析器、nullable 与构建期代码风格检查，并把可空性/未使用变量等编译诊断升为错误 |
| `backend/.editorconfig` | C# 最佳实践规则清单，所有强制规则 `severity = error`；`tests/**/*.cs` 对短生命周期 stub 放宽 CA2000 / CA5394 |

## 强制规则（error）

- **可空性**：`Nullable=enable` + `CS8600`–`CS8625`、`CS0168`/`CS0219`/`CS0414`/`CS0649`/`CS8019` 升为错误。
- **组织与命名**：文件级命名空间（IDE0161）、`using` 置于命名空间外且按 System 优先（IDE0065）、接口 `I` 前缀、类型/成员 PascalCase、参数与局部变量 camelCase（IDE1006）。
- **代码风格**：移除多余 `using`（IDE0005）、简化对象/集合初始化（IDE0017 / IDE0028）、可用 `readonly` 的字段（IDE0044）、移除未使用私有成员与多余赋值（IDE0051 / IDE0059）、简化 `new` 与 `using`（IDE0090 / `csharp_prefer_simple_using_statement`）、空合并/空传播/模式匹配等现代 C# 写法。
- **设计 / 可靠性 / 安全**：释放一次性资源与字段（CA1001 / CA2000 / CA2213 / CA1063 / CA1816）、标准异常构造函数（CA1032）、正确实例化参数异常（CA2208）、转发 `CancellationToken`（CA2016）、P/Invoke 指定 `DefaultDllImportSearchPaths`（CA5392）、不使用不安全随机数（CA5394）。

默认 `AnalysisMode=Recommended` 下的其余 CA 规则仍作为 warning 提示；`NU19xx` 依赖漏洞公告仅作告警，不阻塞代码规范构建。

## 验证方式

```bash
dotnet build backend/api/api.csproj -c Release
dotnet build backend/tests/api.tests/api.tests.csproj -c Release
dotnet test backend/tests/api.tests/api.tests.csproj -c Release
```

CI（`.github/workflows/ci.yml`）与发布脚本（`deploy/deploy.sh`）均调用上述构建命令，因此门禁在 PR 与发布前自动生效。
