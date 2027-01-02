# AP-355：once 迁移脚本禁止新增字段/索引 SQL（校验器 + 后端 UT）

> 依据管理员评论 3033：`加pre commit：迁移 Migration/once 下面的脚本不能有新增字段/索引的sql，这些只能走MigrationRunner`；管理员评论 #3459：`加到 UT 里面是不是更好，build 的时候就可以发现错误`；管理员后续明确：`不需要提交的钩子了`。
> 上一轮调查结论（仓库原先没有任何 git hooks）见 `docs/AP-355-git-hooks-check-audit.md`。本文记录最终落地的 once 守卫：校验器 + 后端 UT（不内置 git 提交钩子）。

## 1. 规则

`backend/api/Migrations/once/*.sql` **不得**包含新增字段 / 索引的 DDL：

| 禁止的语句 | 例子 |
| --- | --- |
| `ALTER TABLE ... ADD ...` | `ALTER TABLE [issues].[Comments] ADD [IsPinned] BIT NOT NULL ...` |
| `CREATE [UNIQUE] [CLUSTERED\|NONCLUSTERED] INDEX ...` | `CREATE INDEX [IX_Comments_IssueId_Pinned_CreatedAt] ON ...` |
| `ALTER INDEX ... ADD / REBUILD / REORGANIZE` | `ALTER INDEX [IX_A] ON [t] REBUILD;` |

正确做法：新增字段 / 索引直接改 `backend/api/Migrations/Tables/<表>.sql`（表脚本包含完整建表列与索引定义），
启动时由 `SharedKit.Data.MigrationRunner`（`RewriteExistingObjects=true`）与 `SchemaSynchronizer` 自动补列 / 补索引对齐存量库。
`once/*.sql` 只保留「删列 / 重命名列 / 数据订正 / 视图 / 种子」等无法声明式对齐的一次性变更（与 `instruction-database.md` §3/§5 一致）。

备注：校验前会剥离 `--` 行注释、`/* */` 块注释与字符串字面量，注释里提到的示例文字不会误报；`ALTER TABLE ... DROP COLUMN` 等不属禁止范围。

## 2. 落地文件

| 文件 | 作用 |
| --- | --- |
| `scripts/check_migrations_once.py` | 校验器（Python 3 标准库，无第三方依赖）。无参数=校验整个 `once` 目录；传文件路径=只校验指定文件（pre-commit 用暂存区文件）；支持 `--root` / `--allowlist`；退出码 0 通过 / 1 违规 / 2 用法错误 |
| `scripts/migrations_once_allowlist.json` | 历史遗留豁免清单（见 §3） |
| `backend/tests/api.tests/MigrationRunnerTests.cs` | 后端 UT `OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist`（AP-372，PR #556）：扫描 once 目录全部 `*.sql`，剥离注释/字符串后匹配同一组禁止 DDL，仅对豁免清单中文件名 + sha256 完全一致的历史脚本放行；`dotnet test` / `scripts/local-check.sh` 即执行，build/test 阶段即可发现违规 |
| `scripts/local-check.sh` | 本地一键门禁：第 1 步运行 `scripts/check_migrations_once.py`，第 3 步运行 `dotnet test`（含上述 UT） |
| `scripts/tests/test_check_migrations_once.py` | 12 个单测（alter add / create index / alter index 拦截、注释与字符串不误报、drop column 放行、豁免 sha 命中与失效、CLI 目录/文件模式） |

使用方式（不需要安装任何 git 钩子；仓库不内置 `pre-commit` / `core.hooksPath`）：

```bash
python3 scripts/check_migrations_once.py   # 手动全量校验
python3 scripts/check_migrations_once.py backend/api/Migrations/once/X_once.sql   # 单文件校验
python3 scripts/tests/test_check_migrations_once.py                               # Python 单测
dotnet test backend/tests/api.tests/api.tests.csproj -c Release --filter OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist   # 后端 UT
bash scripts/local-check.sh                # 一键门禁（含上面两项）

## 3. 历史遗留 once 脚本（按 sha256 豁免）

规则生效前已合并、已在线上执行过的 once 脚本受 `__MigrationLogs` 校验和锁定，**改动任意字节都会导致启动校验失败**（`once 脚本内容变化 → 启动失败`），
因此不能直接改写成 Tables。以下 8 个脚本登记在 `scripts/migrations_once_allowlist.json`，**仅当文件名命中且 sha256 与基线完全一致时豁免**；任何修改都会重新按违规拦截：

| 脚本 | 内容 | 生效工单 |
| --- | --- | --- |
| `AddAgentCommentReads_AP348_once.sql` | 存量库建 `AgentCommentReads` 表 + 索引 | AP-348 |
| `AddCommentPin_AP322_once.sql` | 评论表补 `IsPinned` / `PinnedAtUtc` 列 + 置顶索引 | AP-322 |
| `AddDefaultReleaseEnvironmentColumn_once.sql` | 项目表补 `DefaultReleaseEnvironment` 列 | AP-264 |
| `AddIssueHotfix_AP326_once.sql` | 工单表补 `IsHotfix` 列 | AP-326 |
| `AddIssueLinkType_AP318_once.sql` | 工单关系表补 `LinkType` 列 + 数据订正 | AP-318 / AP-321 |
| `AddProjectDocumentationUrl_once.sql` | 项目表补 `DocumentationUrl` 列 | AP-345 |
| `AddReleaseLogEnvironmentAndTicket_once.sql` | Release 日志表补 `Environment` / `ReleaseTicketKey` 列 | AP-266 |
| `UpgradeApiLogsLegacyColumns_once.sql` | 存量 ApiLogs 补 `McpMethod` / `McpTool` 列 | AP-341 |

以上脚本对应的 `Tables/*.sql` 均已包含同名列 / 索引（全新库直接由表脚本建出），不再需要新的同类 once 脚本；今后新增字段 / 索引一律改 `Tables/`。

## 4. 验证结果

- `python3 scripts/check_migrations_once.py`：`[once-guard] OK: <当前目录全部 once 脚本数> 个 once 脚本无新增字段/索引 SQL`（命中第 3 节豁免清单的历史脚本按 SHA-256 精确放行，其余脚本无 DDL 违规；脚本数随目录动态输出，不写死数字）。
- `python3 scripts/tests/test_check_migrations_once.py`：`Ran 12 tests ... OK`。
- 后端 UT 验证：`dotnet test ... --filter OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist` 通过；在 once 目录临时放入含 `CREATE INDEX` 的探针脚本后 UT 失败并报出违规文件名与规则，删除探针后恢复通过。
- 已移除 git 提交钩子（`.githooks/pre-commit`、`scripts/install-git-hooks.sh` / `.ps1`），校验改由后端 UT（`dotnet test` / `scripts/local-check.sh`）兜底。
