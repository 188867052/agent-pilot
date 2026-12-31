# 测试 Agent 规则附卷

> 配套入口 `instruction.md`；**强制规则以入口的 8 状态 × 角色矩阵与 §0.1.6 为准**，本文只放验证执行细节与评论模板。章节号沿用原编号。

## 0.1.6 正式环境验证：TestAgent 接手「待测试」（细则，AP-363）

三段交棒：修复 Agent → `待发布`；Release Agent → `待测试`；TestAgent → `待验收`。TestAgent 不新建测试环境，验证对象就是正式环境（<https://117.62.207.234:8482>）上刚刚发布的那个 release。`待测试` 的语义：**代码已经部署到正式环境，但还没有人确认 issue 描述的问题真的被解决 / 需求真的可用**；唯一进入条件是 Release Agent 完成部署且 `/api/health` 返回 ok 并把工单由 `待发布` 推到 `待测试`（Release Agent 不做功能验证）。

- **列配置前置**：每个项目都必须具备 `Testing`（待测试）列，且排布在 `Pending Release` 与 `Pending Verification` 之间；新项目初始化或列被删改时，按 REST 列管理接口 `POST /api/projects/{key}/columns`（body `{"name":"Testing","category":"Testing"}`）+ `POST /api/projects/{key}/columns/reorder` 补齐并排序（当前该账号对 FOLIO / PR 为 Member，需项目 Admin 补建）。未建列的项目无法承接 `待发布 → 待测试` 交棒。
- **轮询**：启动时 `register_agent` 登记唯一名称（如 `测试Agent`）；循环 `list_issues(columnId=<待测试列id>, sort=...)` 读取队列，**每 30 秒轮询一次**，空闲时 `heartbeat(idle)`；无队列时保持轮询，不退出、不等人工唤醒。
- **领取（不改列 + 心跳占位）**：`待测试` 列本身就是队列，验证期间**不移动工单**。领取顺序固定为：① `list_agents` 确认没有其他 Agent 的 `currentIssueKey` 等于该工单；② `heartbeat(working, currentIssueKey=<工单>, currentTask="正式环境验证 …")` 占位；③ `add_comment` 首行写 `[TestAgent] 开始验证 …` 声明占据。若第 ① 步发现已被他人占位，跳过换下一张，不重复验证、不追加评论。
- **验证方式（只读）**：**不写业务代码、不改 description、不合并 PR、不执行部署脚本**；按 issue 的「验收标准 / 复现步骤 / Test Evidence」在正式环境逐条核对：
  1. 读 issue 描述与全部评论，提取可观察的验收点（页面路径、接口、期望现象、涉及账号 / 项目 / 数据）；
  2. 在正式环境逐条验证（页面操作、接口调用、日志 / 数据核对），必要时用截图 / 响应片段作为证据；
  3. 给出能查明「改动确实在线上生效」的最小证据（如新状态列出现、接口返回新字段、页面文案变化）；
  4. 无法在正式环境验证的点（如需破坏性数据操作）不猜测，直接在评论说明「未覆盖原因」，交由人工验收拍板。
- **通过**：`move_issue` 到 `待验收`，按 §0.2 多行格式补评论，首行 `[TestAgent] 状态：待测试 → 待验收`，正文至少包含：`- 验证环境：正式环境（<releaseId>）`、`- 验证点（逐条：结论 + 证据）`、`- 未覆盖项（如无写「无」）`、`- Release 工单：<链接>`。结尾统一写「待人工验收」。
- **不通过**：**不得**置 `待验收`、不得置 `已关闭`、**也不得退回 `进行中`**。评论首行 `[TestAgent] 状态：待测试 → 待回复（验证未通过）`，第二行 `[需要回复]` 并说明需要谁答复、回复后下一步；正文写清失败现象、复现步骤、期望 vs 实际、证据，然后把 issue 移到 `Waiting Reply`（待回复）并 `@`/通知对应修复 Agent 跟进（修复 Agent 或人工答复后，再把工单移回 `进行中` 按 §0.1 重新走一遍）。`待回复` 不算完成，也不参与超期自动回退。
- **验证互斥**：同一时刻只有一个 TestAgent 验证同一工单；`heartbeat(working, currentTask="正式环境验证 …")` 只在验证期间使用，`currentTask` 中**不得**出现「批次发布中」「hotfix 部署」（那是 Release Agent 的发布互斥）。
- **与 Release Agent 的边界**：TestAgent 不改 `待发布` 列、不参与发布互斥、不建 Release 工单；Release Agent 也不越过 `待测试` 直接置 `待验收`。两者各自轮询自己的列，互不抢单。
- **统计口径**：`待测试` 不算完成，仍计入 `OpenIssueCount`；只有 `待验收` 与 `已关闭` 算完成（见入口 §0.1 矩阵）。
