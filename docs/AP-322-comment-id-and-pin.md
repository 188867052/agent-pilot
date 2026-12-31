# AP-322：管理员评论 ID 关联与评论置顶

## 背景

管理员在工单评论中直接引用裸数据库评论 ID（例如「管理员评论 2871 退回」），UI 上只显示一串数字，无法知道对应哪条评论，也无法定位或分享。管理员建议：给 ID 加链接 / JS 点击跳转、页面导航栏加搜索框搜索，或提供更好的方案；同时要求评论增加置顶（pin）功能并使用 icon。

## 方案评估

| 方案 | 说明 | 评价 |
|---|---|---|
| 仅给 ID 加链接 / JS 点击跳转 | 卡片上显示 `#ID`，点击跳转 | 必要，但只能解决「卡片上的 ID」，解决不了正文里手写的裸数字 |
| 导航栏加搜索框 | 输入 ID 或关键词搜索 | 搜索范围过大、与工单上下文脱节，且需要跨页检索 |
| **正文引用自动链接 + `#ID` 锚点 + `?comment=` 分享链接 + 评论区搜索（推荐）** | 正文中的「管理员评论 2871」「#2871」「comment 2871」自动变成可点击链接；每条评论卡片带 `#ID` 与复制链接按钮；URL `?comment=<id>` 可直接打开并高亮定位；评论区提供 ID/内容搜索框 | 覆盖「写引用」和「读引用」两端，URL 可分享给他人，改动集中在工单详情页，不污染全局导航 |

采用推荐方案，并补上管理员要求的评论置顶（pin）icon 功能。

## 实现细节

### 1. 评论 ID 关联与定位

- 评论卡片头部显示 `#{id}`，点击即定位；提供「复制此评论链接」按钮，生成带 `?comment=<id>` 的完整 URL。
- 评论正文在**已清洗的 HTML 文本节点**上做引用链接化（跳过 `A/PRE/CODE`），匹配 `管理员评论 2871`、`评论 2871`、`#2871`、`comment 2871`，生成 `<a href="?comment=2871" data-comment-id="2871" class="comment-ref">`。不修改标签属性、不引入 XSS 风险。
- `IssuePage` 事件委托处理 `a[data-comment-id]` 点击：切到评论页签、清空搜索、自动翻到目标评论所在分页、`scrollIntoView` 并高亮 3.6 秒；同时把 `?comment=<id>` 写入 URL（replace 模式，不污染历史记录）。
- 直接打开带 `?comment=<id>` 的链接时，数据加载完成后自动执行同样的定位流程。
- 评论区标题行新增搜索框，按评论 ID 或正文内容过滤，显示匹配数；排序仍支持最新在前/最早在前。

### 2. 评论置顶（pin）icon

- 数据库 `[issues].[Comments]` 增加 `IsPinned BIT NOT NULL DEFAULT 0`、`PinnedAtUtc DATETIME2(7) NULL`，以及 `[IssueId], [IsPinned] DESC, [CreatedAtUtc], [Id]` 覆盖索引；提供幂等启动表脚本与一次性迁移脚本。
- `Comment` / `CommentDto` 增加 `IsPinned`、`PinnedAtUtc`；`CommentService.ListAsync` 按置顶优先、时间其次排序。
- 新增 `PUT /api/comments/{commentId}/pin`（`{ "isPinned": true|false }`），仅项目 `Admin` 可操作，普通成员返回 403；不改动评论正文与编辑归属。
- 前端仅管理员可见置顶按钮，使用 SVG 图钉 icon（实心=已置顶、线框=可置顶）；置顶评论显示紫色「置顶」徽标与左侧强调边，始终排在列表最前。

## 验证

- 后端 `dotnet test tests/api.tests/api.tests.csproj`：326 用例全部通过（新增 `Ap322CommentPinTests`：管理员权限、置顶排序、取消置顶恢复）。
- 前端 `npm run build`（含 `tsc --noEmit`）通过；`npx vitest run`：402 用例全部通过（新增正文引用链接化与 XSS 防护用例）。
- 页面级回归（AP-356 补回）：`IssuePage.test.tsx` 新增 3 个用例——管理员点击图钉置顶评论后评论置顶显示徽标并排在最前、评论搜索框按 ID/内容过滤并显示匹配条数、点击正文引用的评论 ID 高亮对应评论卡片；全量 `vitest run` 102 个文件 / 422 个用例全部通过。
