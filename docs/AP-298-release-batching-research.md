# AP-298 调研：合并多个 issue 的 release（批次发布 / Release Train）怎么做比较好

> 工单：AP-298「调研：合并多个issue的release，避免频繁发布，怎么做比较好」
> 文档版本：v1.1（2026-12-29）｜状态：管理员已确认「按方案 1」——第 1 阶段流程规则已写入 `instruction.md` §0.1.3，第 2 阶段平台化并入 AP-307
> 关联：AP-249（增量发布）、AP-254（Release 日志与不可用时长）、AP-296（第二阶段/第三阶段优化清单）、AP-307（部署 CI 化 + 自动回滚 + Release 日志自动登记）

## 1. 结论摘要

| 问题 | 结论 |
| --- | --- |
| 为什么现在发布频繁？ | 流程是「1 个 issue → 1 个 PR → squash 合并 main → 立即 `deploy/deploy.sh` 发布 → 登记 1 条 Release 日志」。今日（20261229）已发布 **30 次**，平均每次不可用约 **2.4 s**，累计不可用 72 s；单次「构建 + 上传 + 重启 + 健康检查」约 26–30 s（不含测试）。 |
| 推荐方案 | **「待发布队列 + 双阈值窗口」的批次发布（Release Train）**：PR 合并后不立即发布，issue 先停在看板已有的 **待发布** 列；当队列满足「≥ 3 个待发布」或「最早一条等待满 30 分钟」或「固定发布时点」任一条件时，一次性发布 main 当前 HEAD，批次内 issue 统一推进到 **待验收**，Release 日志记录批次与 issue/PR 列表。紧急修复（hotfix）可单发插队。 |
| 不建议的方案 | 发布分支（release/x.y 再合并回 main）：与当前 squash-to-main + 按 main 清单增量发布的机制冲突，增加合并与冲突成本；特性开关（feature flag）：需要额外的开关平台与清理纪律，对当前规模过重；按迭代/里程碑发布：粒度过粗，问题修复要等整个迭代。 |
| 预期收益 | 按今日 30 次 / 约 9 个 issue（含返工）估算，窗口合并后发布次数可降到 **8–12 次/天**（下降 60%–70%），累计不可用窗口同步下降；issue 从合并到验收的等待上限可控在 30 分钟内。 |
| 落地路径 | 第 1 阶段（流程规则，0 代码，立即生效）：Agent 改为「攒批发布」；第 2 阶段（平台化，与 AP-307 一起做）：`待发布` 列自动入队 + 批次 Worker / API + Release 日志扩展批次字段 + 自动推进状态与评论；第 3 阶段：GitHub Actions 构建/发布/回滚。 |

## 2. 现状与实测基线（2026-12-29）

### 2.1 当前发布链路

1. Agent 在分支 `AP-<编号>-…` 提交改动 → PR → squash merge 到 `main` → 删除分支；
2. `deploy/deploy.sh`：前端 `npm run build` + 后端 `dotnet publish -r linux-x64 --self-contained` → 生成 `release-manifest.json`（sha256/大小/权限）与 `SHA256SUMS` → 拉取线上 `current` release 清单做差集，只打包变化文件 → `scp` 上传 → 远端 `stage-release.sh` 从未变动的上一 release 硬链接复用文件并逐文件校验 → 切换 `current` 软链并重启 `agent-pilot.service` → `curl /api/health` 健康检查；
3. 启动时执行数据库脚本：`Tables/*.sql`（全量幂等）、`once/*.sql`（按 `once/_Order.txt` 只执行一次）、`Seeds`、`StoredProcedures/*.sql`（每次启动全量 `CREATE OR ALTER` 并校验结果集契约）；
4. Agent 手动调用 `POST /api/release-logs` 登记 Release 日志（releaseId、包大小、起止时间、不可用毫秒数）。

### 2.2 今日发布数据（Release 日志，`/api/release-logs`）

| 指标 | 数值 |
| --- | --- |
| 20261229 当日发布次数 | 30 次（Release 日志 id 48–77，releaseId 前缀 `20261229`） |
| 单次不可用时长（实测） | 最小 1,618 ms / 中位 2,355 ms / 平均 2,410 ms / 最大 3,063 ms |
| 累计不可用时长 | 72,309 ms（约 72 s） |
| 单次归档大小 | 后端小改动约 51 KB；前后端一起改动约 0.5–1.0 MB（增量后） |

### 2.3 现有流程里已具备的「批次」基础

- **看板已有「待发布」列**：状态流转为 草稿 / 待办 / 进行中 / 待回复 / **待发布** / 待验收 / 已关闭。目前 Agent 处理完直接从「进行中 → 待验收」，`待发布` 列长期为 0，正好可以承载「PR 已合并、等待随批次发布」的队列语义。
- **增量发布按 main 清单差集**：一次发布包含当时 main 上所有已合并改动，天然支持「多个 issue 一起发」——只需要把「合并后立即发布」改成「达到批次条件后再发布」。
- **Release 日志**：已有 releaseId / 包大小 / 起止时间 / 不可用时长，缺的是批次与 issue / PR 的关联字段。
- **迁移脚本幂等**：`Tables`、`StoredProcedures` 每次启动全量重放；`once` 按 `_Order.txt` 只执行一次——批次内多条 `once` 脚本会在同一次启动连续执行，需要「一次失败即整批启动失败并回滚」。

## 3. 候选方案对比

| 方案 | 做法 | 发布次数 | 反馈延迟 | 实现成本 | 风险 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **A. 定时窗口 / 批次发布（Release Train）** | 合并后进「待发布」队列，按固定时点或数量/等待时间阈值统一发布 | 低（可配置） | 可控（上限 = 窗口时长） | 低（流程）/ 中（平台化） | 低：整批成功或整批回滚 | **推荐** |
| B. 现状：每 issue 一发布 | 合并即发布 | 高（今日 30 次） | 最低 | 0 | 每次重启都有 2–3 s 不可用；发布日志/通知噪声大 | 仅 hotfix 保留 |
| C. 发布分支（release/x.y）攒 PR 一次性合并回 main | 从 main 切发布分支，多个 PR 先合到发布分支，窗口时再合回 main | 低 | 可控 | 中高：与 squash-to-main、按 main 增量发布冲突，需处理分支同步与冲突 | 中 | 不推荐 |
| D. 特性开关 + 主干持续发布 | 代码随时上线、开关控制可见性 | 高（但无感） | 最低 | 高：需要开关平台、开关清理与测试矩阵 | 中 | 规模更大后再考虑 |
| E. 按迭代 / 里程碑发布 | 迭代结束时统一发 | 最低 | 最差（天级） | 低 | 生产缺陷修复等待过久 | 不推荐 |

## 4. 推荐方案：待发布队列 + 双阈值窗口的批次发布

### 4.1 核心规则

1. **入队**：PR squash 合并到 `main` 后，issue 不再直接进「待验收」，而是由 Agent 置为「待发布」并评论「已合并 PR #xxx（commit），等待随批次发布」。
2. **触发条件（任一满足即发布，先到先发）**：
   - 数量阈值：待发布队列 ≥ **3** 个 issue（`ReleaseBatch:MinSize`）；
   - 时间阈值：队列中最早一条已等待 ≥ **30 分钟**（`ReleaseBatch:MaxWaitMinutes`）；
   - 固定窗口：可选配置发布时点（如工作日 11:00 / 15:00 / 18:00，`ReleaseBatch:Windows`），作为兜底节拍。
3. **紧急通道（hotfix）**：管理员标注 `hotfix` 或 P0 阻断缺陷可不入队立即发布，单发一条 Release 日志，批次字段为空。为避免滥用，hotfix 仅限管理员标注。
4. **上限保护**：单批最多 **8** 个 issue（`ReleaseBatch:MaxSize`）。超过时按入队先后拆成多批，避免一次发布变化面过大、回滚代价过高。
5. **批次结束后统一推进**：发布成功 + 健康检查通过后，批次内所有 issue 由「待发布 → 待验收」，每条 issue 评论同一 releaseId、批次号、本次归档大小/不可用时长；发布失败回滚则保持「待发布」并评论失败原因。

### 4.2 批次与 issue / PR 的关联模型

在现有 Release 日志上扩展（或新增批次表，二选一，推荐后者便于后续查询）：

```text
ReleaseBatch
  Id             PK
  ReleaseId      NVARCHAR(32)   -- 对应 Release 日志 releaseId，如 20261229T073654Z
  Status         Pending / Deploying / Succeeded / RolledBack
  TriggerReason  Size / Age / Window / Hotfix
  CreatedAtUtc, StartedAtUtc, FinishedAtUtc
  UnavailableMs, PackageSizeBytes, CommitSha

ReleaseBatchItem
  BatchId        FK
  IssueId / IssueKey
  PullRequestNumber
  PrUrl, MergeCommitSha
```

- Release 日志（对外展示的那条）保持现有字段不变，增加可选的 `IssueKeys` 文本（如 `AP-264,AP-301,AP-309`），列表页可直接看出「这次发了什么」；
- 每个 issue 的评论里写 releaseId，便于从工单反查发布；批次详情可从 releaseId 反查全部 issue。

### 4.3 与现有流程和 AP-307 的衔接

| 现有能力 | 批次发布后 |
| --- | --- |
| `deploy/deploy.sh` 增量发布 + 健康检查 | 不变，仍以 `main` HEAD 为构建源；批次只是一层「何时发布 + 发哪些 issue」的编排 |
| Release 日志（Agent 手工补登） | 由批次流程在第 2 阶段自动登记（一条批次一条 Release 日志），正好与 AP-307「Release 日志自动登记」合并实现 |
| 健康检查失败无回滚 | 批次发布更需要自动回滚（AP-307 第 1 项）：失败时切回 `previous` 软链，批次标记 `RolledBack`，issue 留在「待发布」 |
| GitHub Actions CI | AP-307 的 PR 流水线（tsc + vitest + dotnet test）作为合并门禁，合并即「可发布」；main 合并后的批次部署可由 Actions `workflow_dispatch` / 定时触发，保留人工审批卡点 |
| `once` 迁移脚本 | 批次内多条 `once` 在同一次启动按 `_Order.txt` 顺序执行；发布前在 CI/本地先跑一次空库 + 存量库演练，避免一条失败导致整批启动失败 |
| 回滚与数据库 | `once` 迁移只做向后兼容的扩展（先加列/加表、不立刻删旧结构，expand-contract），保证切回 `previous` 旧代码仍能运行 |

### 4.4 一天的实际节奏示例（按今日数据推演）

今日实际：30 次发布（约 9 个 issue，含 AP-264 因一次 `once` 脚本补发 1 次、AP-301 返工 1 次、AP-296 多次优化与回滚等）。
若按「≥ 3 个待发布或等待 30 分钟」批次规则，典型工作日会收敛为：

- 上午窗口：合并 AP-264、AP-300、AP-299 → 1 次发布（3 个 issue）；
- 午后窗口：AP-301 + AP-301 返工 + AP-309 → 1–2 次发布；
- 零散单条：累计到数量或 30 分钟阈值再发；
- 预计 8–12 次/天，累计不可用从 72 s 降到约 20–30 s，且 `待发布` 列一眼可见「哪些改动已合并但还没上线」。

## 5. 风险与对策

| 风险 | 说明 | 对策 |
| --- | --- | --- |
| 反馈延迟变长 | 单条 issue 合并后最多等 30 分钟才上线 | 阈值可配（如 15 分钟）；hotfix 单发；管理员可手动「立即发布当前队列」 |
| 多 issue 一起失败难定位 | 同一批 3–8 个 issue 共用一个 release，出问题时要判断是哪条引入 | 每批 ≤ 8 个 issue；批次详情记录 PR/commit；失败自动回滚到 `previous` 后按 PR 二分定位；PR 流水线已有全量测试兜底 |
| 多条 `once` 脚本叠加失败 | 启动时按序执行，任一条失败阻止启动 | 合并前 CI 用全新库 + 存量库快照各跑一遍迁移；脚本必须幂等（`IF COL_LENGTH(...) IS NULL` / `IF OBJECT_ID(...) IS NULL`） |
| 回滚后数据库已前滚 | `once` 迁移不会随软链回退 | 只做向后兼容变更（expand-contract）；破坏性清理放到后续独立发布 |
| `main` 在窗口期间被继续合并 | 批次发布的是窗口时的 main HEAD，可能带上后合并的改动 | 批次创建时记录 `CommitSha`，发布前校验 main HEAD 未变化或把新合并的 PR 纳入下一批；发布期间 Agent 不合并新 PR（或 GitHub merge queue） |
| 队列被个别 issue 卡住 | 某条处于「待发布」但还没准备好发布 | 仅「PR 已合并 + 测试通过」才入队；发布只读取队列成员，不等待未合并 issue |
| 并发发布冲突 | 两个 Agent 同时触发 deploy | 发布锁（本机/Redis 或 ReleaseBatch 状态机 Pending→Deploying 原子更新）；同一时刻只允许一个批次处于 Deploying |

## 6. 落地计划

### 第 1 阶段：流程规则（0 代码，先跑起来）—— 已落地，规则见 `instruction.md` §0.1.3

- 调整 Agent 处理规则：PR 合并后 issue 置「待发布」并评论合并信息；当 `待发布` 达到 3 条 / 最早一条超过 30 分钟 / 管理员要求时统一发布；hotfix 例外；
- 批次发布时，在维护者侧统一执行一次 `deploy/deploy.sh`，登记 1 条 Release 日志并在其说明中列出本次包含的 issue 与 PR；把批次内 issue 统一由「待发布」移到「待验收」并逐条评论 releaseId；
- 用 1 周数据对比：发布次数、累计不可用时长、合并到验收的平均/最大等待时间。

### 第 2 阶段：平台化（建议与 AP-307 合并为一个迭代）

- 新表 `ReleaseBatch` / `ReleaseBatchItem`（Hangfire/定时后台服务 `ReleaseBatchWorker`，或直接用 `IHostedService` 按分钟检查阈值）；
- `POST /api/release-batches`（手动立即发布当前队列）、`GET /api/release-batches`（批次列表与详情，IssueKeys、ReleaseId、Status）；
- 队列来源：看板「待发布」列 + issue 关联的已合并 PR；批次完成自动更新 issue 状态/评论、自动登记 Release 日志（与 AP-307 自动登记合并）；
- 后台执行 `deploy/deploy.sh` 或触发 GitHub Actions `workflow_dispatch`（推荐后者，把 SSH 凭据与部署逻辑放 Actions 环境，保留人工审批卡点）。

### 第 3 阶段：CI/CDC 融合（AP-307 范围）

- PR 流水线（tsc + vitest + dotnet test + SpLint + 迁移演练）作为合并门禁；
- main 合并后按批次规则触发构建与部署；健康检查 + 冒烟接口失败自动回滚（`previous` 软链）并把批次标记为 `RolledBack`；
- 发布前后对比 `/api/health`、错误率、P95，异常自动中止。

## 7. 度量与验收建议

| 指标 | 现状（20261229） | 目标（批次发布后） |
| --- | --- | --- |
| 每日发布次数 | 30 | 8–12（下降 ≥ 50%） |
| 每日累计不可用时长 | 72.3 s | ≤ 30 s |
| 合并 → 待验收等待时间（P95） | 约 1 个 issue 的构建时间（即时） | ≤ 30–45 分钟（窗口上限） |
| 单条 issue 平均发布次数 | 约 3.3 次（含返工补发） | ≤ 1.3 次 |
| 发布失败自动回滚 | 无（人工） | 100% 自动（AP-307） |

## 8. 待确认问题（供管理员拍板）

1. 数量阈值 / 时间阈值取值：建议 `MinSize=3`、`MaxWaitMinutes=30`、`MaxSize=8`，是否认可或修改？
2. 是否同意把看板已有的 **待发布** 列正式作为发布队列（Agent 合并后进待发布，发布成功后批量进待验收）？
3. hotfix 的判定与权限：仅管理员标注 `hotfix` 实时单发，还是 P0/High 缺陷也允许 Agent 直接单发？
4. 落地顺序：先按第 1 阶段流程规则运行并观察 1 周，第 2 阶段并入 AP-307 一起开发，是否可行？
