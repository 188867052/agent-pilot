# AP-312 调研：让 Agent 为每次 Release 提 Release Ticket 的评估与建议

- 状态：待管理员确认方案（P1 文档已就绪，P2/P3 待拍板后实施）
- 关联：AP-298（批次发布 / Release Train）、AP-254（Release 日志与不可用时长）、AP-310（时区）、DELIVERY 项目看板 <https://117.62.207.234:8482/DELIVERY/board>
- 说明：当前 Agent 账号（`agent@sso.com`）不是 DELIVERY 项目成员，MCP 读取 `get_project` / `list_issues` 返回「你不是该项目成员」，本文基于 Agent Pilot 现有发布体系与需求描述作答；DELIVERY 看板内的既有模板 / 列需管理员补充或授权后核对。

## 1. 结论（先给答案）

**方向值得做，但不建议「让 Agent 每次手工提一张 release ticket」这种形态。** 推荐 **方案 C：由发布脚本 / 服务端在每次发布成功后自动生成并维护一张「发布单（Release Ticket）」，Release 日志与工单双向关联**，Agent 只负责按 §0.1.3 批次发布并在收尾评论引用工单链接。

- 该做的是「**发布可追溯**」：一次发布（一个批次或一次 hotfix）到底带了哪些 issue / PR、谁触发、归档多大、不可用多久、是否回滚、验证结论是什么，目前散落在各 issue 的收尾评论里，要反查只能靠 grep 评论。
- 不该做的是「**把发布单变成人工填写的额外作业**」：Release Train 后目标 8–12 次/天，若每张 release ticket 都要 Agent 手工创建、手工填描述、手工更新状态，会引入大量低价值工单与操作步骤，且极易漏填、错填、与 Release 日志口径不一致。
- 只有把「建单 + 填单 + 关联 + 回写」做成发布流水线的**自动副产物**，「提 release ticket」才是净收益。

## 2. 现状盘点

| 已有能力 | 内容 | 缺口 |
|---|---|---|
| Release 日志（`release` 表 / `ReleaseLog`） | `ProjectName`、`ReleaseId`、`PackageSizeBytes`、`StartedAtUtc`、`FinishedAtUtc`、`UnavailableMs`、`ReportedByUserId`，设置页「发布日志」可按条查看、时区已修正（AP-310） | 不记录**本次发布包含哪些 issue / PR**、发布类型（批次 / hotfix / 单发）、批次号、是否回滚、失败原因；不是工单，不能评论、不能挂附件、不能进看板 |
| §0.1.3 批次发布（AP-298） | 合并 → 待发布队列 → 批次触发 → 一次部署 → 1 条 Release 日志 → 各 issue 评论写同一 releaseId / 批次号 / 归档大小 / 不可用时长 | 批次信息只存在于评论正文；DELIVERY 看板看不到发布节奏；跨项目追踪靠人工翻评论 |
| issue 收尾评论 | 每条 issue 记录自己的 PR / 部署 / 线上校验 / 证据 / 删除分支 | 一次发布与 N 条 issue 是 1:N 关系，**没有 1（发布）-> N（issue）的反向索引** |
| DELIVERY 项目看板 | 交付侧手工看板（链接见需求描述） | Agent 无成员权限，无法读/写；发布单若要落到这里需先授权并定模板 |

**核心痛点**：现在反查「2026-12-29 08:49 那次发布带了什么、有没有失败回滚」要从 Release 日志的 1 条记录 + 各 issue 评论拼接；发布作为一等对象缺少承载。

## 3. 方案对比

| 维度 | A. 不改（Release 日志 + issue 评论） | B. Agent 手工每发布提 1 张 ticket | **C. 自动生成发布单（推荐）** | D. 只扩 Release 日志字段，不建 ticket |
|---|---|---|---|---|
| 发布可追溯 | 差（需翻评论） | 好 | **好** | 中（有字段无讨论/附件） |
| 看板可见性 / 发布节奏 | 无 | 好 | **好**（DELIVERY 看板） | 无 |
| 额外人工操作 | 0 | 每发布 1 次创建 + N 次更新 | **0**（自动建单） | 0 |
| 口径一致性 | 中 | 差（易与 Release 日志不一致） | **强**（同一数据源生成） | 中 |
| 工单噪声 | 0 | 高（8–12 张/日） | **可控**（自动、可聚合） | 0 |
| 实施成本 | 0 | 低（加规则） | 中（后端 1 张表/字段 + 发布脚本回调 + 权限） | 低 |
| 依赖 | — | Agent 需为 DELIVERY 成员 | 服务端/发布账号写入，**不依赖 Agent 项目权限** | — |

结论：**C > D ≈ B > A**。若短期不想动代码，可先做 **B 的轻量版**（每天/每批次 1 张、只由批次收尾时创建），但必须接受口径靠人维护的缺陷。

## 4. 推荐方案 C：自动发布单

### 4.1 发布单（Release Ticket）长什么样

- 归属：DELIVERY 项目看板；类型 `Release`（或 DELIVERY 项目已有发布类工单类型/模板，需管理员确认）；标题 `Release <releaseId>`（如 `Release 20261229T084943Z`），hotfix 标注 `Release <releaseId> (hotfix)`。
- 粒度：**一次实际部署 = 1 张**（批次 1 张、hotfix 1 张）。队列为空时当日无单。可选聚合：同日多次 hotfix 在当日 18:00 汇总一张「hotfix 日汇总」评论，但不合并主单。
- 内容（自动生成，禁止人工改写结构化字段）：
  - 发布编号 `releaseId`、批次号（如 `batch-20261229-01`）、发布类型（批次 / hotfix / 管理员要求单发）；
  - 触发方式：数量阈值 / 等待 30 分钟 / 11:00·15:00·18:00 窗口 / hotfix；
  - 变更清单：本批 issue 列表（`AP-302` 等）+ 对应 PR 链接 + squash commit；
  - 发布结果：归档大小、变化文件数、不可用时长（ms）、起止时间（Asia/Shanghai 展示，UTC 存储，沿用 AP-310 规则）；
  - 校验结果：`/api/health`、线上校验摘要、证据截图（附件）；
  - 状态：`Deployed` / `Rolled Back` / `Failed`；
  - 关联：Release 日志 id（与设置页「发布日志」同一条记录互链）。
- 生命周期：发布成功即建单并置「已发布」；失败/回滚时在该单追加评论说明并置「已回滚」，**不删除**。发布单不进入迭代完成度量，不占用 issue 吞吐统计（DELIVERY 项目统计口径需排除类型 `Release`）。

### 4.2 数据与接口（最小改动）

1. `ReleaseLogs` 表新增字段（或新建 `ReleaseTickets` 表）：
   - `ReleaseType`（`Batch` / `Hotfix` / `Single`）
   - `BatchNo`（`string?`，批次号）
   - `TriggerReason`（`count` / `wait` / `window` / `hotfix` / `admin`）
   - `IssueKeys`（`string?`，逗号分隔或 JSON，本批 issue 列表）
   - `Status`（`Deployed` / `RolledBack` / `Failed`）
   - `ExternalTicketKey`（`string?`，DELIVERY 发布单 key，回写关联）
   - `PrUrls`（`string?`，本批 PR 链接 JSON）
2. 服务端：`ReleaseLogService.CreateAsync` 成功后调用 `ReleaseTicketService.EnsureTicketAsync(releaseLogId)` —— 以系统/服务账号（或 `ReportedByUserId` 对应账号）向 DELIVERY 项目 `create_issue` 建单并回写 `ExternalTicketKey`；对同一 `releaseId` 幂等（已存在则更新/追加评论，不重复建单）。
3. 发布脚本：`deploy/deploy.sh` 保持不动；批次收尾脚本把本批 issue/PR/触发原因传给 `POST /api/release-logs`（扩展字段，向后兼容：旧客户端不传时按现状处理、不建单）。
4. 权限：给服务账号（或 Agent 账号）增加 DELIVERY 项目的 `Member`（只允许建发布单、评论，不允许关闭/改他人 issue）；或由服务端「发布单系统账号」建单，Agent 不直接进 DELIVERY。**需管理员确认 DELIVERY 项目当前成员/角色模型与发布单所在列**。
5. 回滚/失败：§0.1.3 失败处理不变，在发布单评论说明失败阶段与保留的上一 release，状态置 `RolledBack` / `Failed`。

### 4.3 与 §0.1.3 的衔接（规则改动草案）

- 批次发布成功并登记 Release 日志后：**若发布单已自动生成**，在各 issue 收尾评论的「部署」行后追加一行 `- **发布单**：<DELIVERY 发布单链接>`，不改变现有三行格式，不要求 Agent 手工建单。
- 若采用 B 轻量版（管理员明确要求试运行）：在 §0.1.3 新增「每次批次/ hotfix 发布后由执行该批次的 Agent 在 DELIVERY 项目建 1 张发布单，标题/字段按模板，创建后回填各 issue 评论」，并明确 `autoExecute=false` 的工单不建单。

## 5. 收益与成本（量级估算）

- 收益：发布单 ≤ 12 张/天、约 8–12 张/天（Release Train 后）；每个发布单汇聚 1–8 个 issue，发布追溯从「翻评论 5–10 分钟」降到「打开 1 张单 10 秒」；可用于计算发布频率、回滚率、Lead time（合并→上线）与不可用时长趋势（与 AP-308 业务指标面板天然共享数据源）。
- 成本：后端实体/接口扩展约 0.5–1 人日；脚本改造半天；DELIVERY 项目权限/模板确认 0.5 天；测试 + 部署 0.5 天。**不引入每发布一次的人工步骤**。

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 工单噪声大 | 一次部署一张、自动生成、不要求人工填写；DELIVERY 统计排除 `Release` 类型；可按日聚合评论 |
| 与 Release 日志口径不一致 | 同源生成（同一 `ReleaseLog` 记录），发布单只读展示，不允许手改结构化字段 |
| Agent 无 DELIVERY 权限 | 服务端使用「发布单系统账号」写入，或管理员把 Agent 加入 DELIVERY 并最小权限（Member） |
| 建单失败拖累发布 | 建单为**后置异步、非阻塞**：发布成功即返回，建单失败只记日志并重试，不影响部署与 issue 收尾 |
| 发布单占用迭代速度 | 类型 `Release` 不计入完成数/点数（与 §0.1 统计口径一致），DELIVERY 看板单独列 |

## 7. 建议的推进步骤

1. **P1（本文档）**：记录评估与方案 C，已提交 PR；请管理员确认（DELIVERY 项目发布单类型/列/权限、是否接受自动建单、是否保留手工轻量版作为过渡）。
2. **P2**：若确认 C —— `ReleaseLogs` 扩展字段 + `ReleaseTicketService` 幂等建单 + `POST /api/release-logs` 扩展入参 + 单测；批次收尾脚本回填发布单链接。
3. **P3**：DELIVERY 看板发布单展示（发布列表 / 结果徽标），并把发布频率、回滚率、不可用时长接入 AP-308 业务指标面板。

## 8. 待管理员回答

1. 是否认可方案 C（自动生成发布单），还是先用 B（Agent 手工提）试运行？
2. 发布单落在 DELIVERY 项目的哪个类型 / 列 / 模板？是否允许服务账号写入？
3. DELIVERY 看板的统计是否排除 `Release` 类型，避免污染迭代完成度？
