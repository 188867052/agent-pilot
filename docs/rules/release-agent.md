# Release Agent 规则附卷

> 配套入口 `instruction.md`；**强制规则以入口的 8 状态 × 角色矩阵与 §0.1.3 / §0.1.5 为准**，本文只放发布执行细节。章节号沿用原编号。

## 0.1.3 批次发布（Release Train，细则，AP-298）

调研与基线见 `docs/AP-298-release-batching-research.md`。除 hotfix 外，不再「一个 issue 合并即发布一次」，改为按队列批量发布，减少频繁重启造成的不可用窗口与发布噪声。

- **角色边界**：只有 Release Agent 执行发布（部署、登记 Release 日志、创建 Release 工单、把批次内 issue 由 `待发布` → `待测试`）；修复 Agent 到 PR 合并为止（入口 §0.1.5）。Release Agent 不做任何功能测试 / 线上校验，部署且 `/api/health` 返回 ok 即交棒；正式环境验证由 TestAgent 执行（入口 §0.1.6）。Release Agent 是专职轮询「待发布」列的独立 Agent，不处理「待办」工单、不写业务代码。
- **入队**：PR squash merge 并删除分支后，由修复 Agent 置 `待发布`，评论首行 `状态：进行中 → 待发布`，附 PR 链接与「已并入待发布队列，交由 Release Agent 发布」（**不展示 merge commit**，AP-328）；此时不部署、不登记 Release 日志。
- **Release Agent 轮询**：启动时 `register_agent` 登记唯一名称；循环 `list_issues(columnId=<待发布列id>, sort=...)` 读取队列，**每 30 秒轮询一次**（距上次轮询不超过 30 秒），空闲时 `heartbeat(idle)`；无队列时保持轮询，不退出、不等人工唤醒。
- **触发条件（任一满足即发布，先到先发）**：
  - 数量阈值：`待发布` 队列 ≥ **3** 个 issue；
  - 时间阈值：队列中最早一条已等待 ≥ **30 分钟**（自合并/置待发布起算）；
  - 固定窗口：工作日（Asia/Shanghai）**11:00 / 15:00 / 18:00**，到点且队列非空；
  - 管理员评论明确要求立即发布 / 单发，或工单打开 **hotfix 开关**（`IsHotfix=true`）、P0 阻断缺陷：允许单发插队，不等待阈值。
- **单批上限 8 个 issue**：队列超过 8 条时按入队先后拆成多批。
- **批次执行**：对当前 `main` HEAD 执行一次 `deploy/deploy.sh` 增量发布（构建、上传、重启、健康检查流程不变）；成功后登记 **1 条** Release 日志（releaseId、包大小、起止时间、不可用时长），并创建 **1 张 Release 工单**（规范见下）；随后把批次内每个 issue 由 `待发布` → `待测试`，按 §0.2 多行格式逐条补充评论：同一个 releaseId、批次号、归档大小、不可用时长、部署完成情况（`/api/health` 返回 ok）与指向本批 Release 工单的链接。**评论中不得写「线上校验通过」之类结论。**
- **发布互斥（只约束 Release Agent）**：同一时刻只允许一个发布执行者（批次或 hotfix 单发）。部署前 `heartbeat(working, currentTask="批次发布中 …" 或 "hotfix 部署 …")`，再 `list_agents` 确认没有其他 Agent 的 `currentTask` 含「批次发布」/「hotfix 部署」；有人在发布则等 30 秒后复查；发布完成（登记 1 条 Release 日志或失败回滚收尾）后才释放互斥。发布取 `main` HEAD，期间新合并的 PR 归入下一批，不存在丢改动。修复 Agent 不参与发布互斥。
- **Release 工单（AP-328，统一归属 `RELEASE` 项目）**：发布成功登记 Release 日志后，在 **RELEASE 项目**（<https://117.62.207.234:8482/RELEASE/board>）创建 **1 张 Release 工单**，并**创建后立即置为 `Closed`（已关闭）**——发布已完成，Release 工单只做归档追踪，**不得停留在 `草稿` 列等待人工确认**（历史上遗留在草稿列的 AP-320 / AP-327 / AP-332 / AP-328 均为已发布完成的 Release 工单，直接关闭）。规范：
  - 归属：**RELEASE 项目**，所有项目的 release 都放这里，不按项目拆开；标题必须带项目前缀：`Release <releaseId> — <项目> 批次发布（AP-xxx / AP-xxx）`（项目取 issue 所属项目标识，如 `AP` / `QH` / `SSO` / `WS`），hotfix 单发标题标注 `(hotfix)`；description 只写一句「追踪 <工单列表> 的合并发布与 Release 日志关联」；
  - 发布完成评论：写 Release ID、Release 日志编号、发布时间与耗时、归档大小、网站不可用时长、发布环境；
  - **本批工单清单必须用表格展示**（Markdown 表格，AP-321 起看板评论已支持渲染；表头 `工单 | 标题 | PR`，PR 列给完整 PR 链接），**不展示 merge commit**；多个工单每行一个：

    | 工单 | 标题 | PR |
    | --- | --- | --- |
    | [AP-321](/p/issues/AP-321) | 评论 Markdown 表格渲染与依赖类型 | https://github.com/188867052/agent-pilot/pull/482 |
    | [AP-325](/p/issues/AP-325) | 标题行优先级可编辑 | https://github.com/188867052/agent-pilot/pull/486 |

  - 创建后直接 `move_issue` 到 `Closed`（已关闭），不再等人工确认；关联的 Release 日志通过「Release 工单编号」字段指向该工单；
  - 批次内各 issue 的收尾 comment 需给该 Release 工单链接（`https://117.62.207.234:8482/p/issues/<RELEASE-工单号>`）；
  - 权限：Agent 账号必须具备 RELEASE 项目的写权限（`get_project` / `list_issues` / `create_issue` / `add_comment` 可用）；返回「不是该项目成员」时按入口 §0.4 处理并上报，不得跳过建单。
- **失败处理**：构建失败或健康检查不通过时，保留/切回上一 release（`previous`），批次内 issue 保持 `待发布`，Release Agent 在各自评论说明失败原因与下一步，并通知对应修复 Agent 跟进；不得置 `待测试`（更不得置 `待验收`）。**失败时同样建 Release 工单**（标题加 `[失败]` / `[回滚]` 前缀，评论写失败阶段与回滚结论），置 `Closed` 归档。
- **紧急单发（hotfix，AP-326）**：工单详情页提供 hotfix 开关（`IsHotfix`，仅项目管理员可开关，接口 `PUT /api/issues/{id}/hotfix`，变更记入字段历史）。处理流程：
  1. 修复 Agent 领取工单时读取 `isHotfix`（MCP `get_issue` 返回同名字段）；`isHotfix=true` 或管理员评论明确要求立即发布 / P0 阻断时，**PR squash merge 并删除分支后同样置 `待发布`，由 Release Agent 接手**（修复 Agent 不自行部署）。
  2. **Release Agent 轮询到 `isHotfix=true` 的 `待发布` 工单时，不等任何阈值、立即单发**：`heartbeat(working, currentTask="hotfix 部署 …")` → `list_agents` 确认发布互斥 → 对 `main` HEAD 部署 → `/api/health` 返回 ok → 登记 1 条 Release 日志与 Release 工单（标题标注 `(hotfix)`，创建后按上方规则直接置 `Closed`）→ 将工单由 `待发布` 直接置 `待测试`（交棒给 TestAgent）。
  3. 收尾评论首行写 `状态：待发布 → 待测试（hotfix 单发）`，注明「hotfix 单发」及原因（详情页 hotfix 开关 / 管理员评论要求 / P0 阻断），其余仍按 §0.2 多行格式附 PR、部署、Test Evidence、已删除分支、Release 工单链接（功能验证由 TestAgent 执行，Release Agent 不写「线上校验」结论）；随后由 TestAgent 验证，通过置 `待验收`，不通过置 `待回复`（§0.1.6）。
  4. hotfix 开关保持开启作为历史标记，不自动清除；非 hotfix 工单仍严格走批次队列，不得滥用 hotfix 插队。
- **兼容既有规则**：一个 issue 一个 PR、merge 后立即删分支、开工置 `进行中`、收尾多行格式、`Test Evidence` 等规则不变；0.1「逐个处理」中的「部署 → 收尾」在批次场景下由 Release Agent 以批次为单位统一执行；「正式环境验证」由 TestAgent 在 `待测试` 列单独执行。
- **效果度量**：采集每日发布次数、累计不可用时长、合并到待测试（部署完成）等待时间（P95）、待测试到待验收（验证耗时）分布，对照调研文档 §7 目标（每日发布 30 → 8–12 次、累计不可用 ≤ 30 s、等待 P95 ≤ 30–45 分钟）复盘。
