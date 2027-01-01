# instruction.md 重构映射表

> 基线：main `instruction.md`（379 行 / 60,644 B，blob `3f8fbe0a…`，AP-368 后口径）。入口自洽，附卷只放细节；章节号只调位置不重编号（`0.1.3 → 0.1.4 → 0.1.5 → 0.1.6`）。

## 章节号定位

| 原章节 | 新位置 |
|---|---|
| 0、0.1 | `instruction.md` §0、§0.1 |
| 0.1.1 | `instruction.md` §0.1.1（硬约束）+ `dev-agent.md` §0.1.1（细则）+ `github-api-cookbook.md`（操作） |
| 0.1.2、0.1.2.1 | `instruction.md` 同名节（硬约束）+ `dev-agent.md` 同名节（细则） |
| 0.1.3 | `instruction.md` §0.1.3（硬约束）+ `release-agent.md` §0.1.3（细则） |
| 0.1.4 | `instruction.md` §0.1.4（硬约束）+ `dev-agent.md` §0.1.4（细则） |
| 0.1.5 | `instruction.md` §0.1.5 |
| 0.1.6 | `instruction.md` §0.1.6（硬约束）+ `test-agent.md` §0.1.6（细则） |
| 0.2、0.2.1 | `instruction.md` 同名节（硬约束）+ `comment-and-evidence.md` §0.2 / `dev-agent.md` §0.2.1 |
| 0.3 | `instruction.md` §0.3（硬约束）+ `comment-and-evidence.md` §0.3（细则） |
| 0.4、1 | `instruction.md` §0.4、§1 |
| 评论身份标记 / Agent 处理日志 / Agent 心跳上报 | `instruction.md` 同名章节 |

## 逐段核对（原行号 → 新位置）

| 原行号 | 内容 | 新位置 |
|---|---|---|
| 1–5 | 必读提示、main 最新版拉取（AP-204） | `instruction.md` 头部 |
| 9–21 | PR 铁律、分支名、一 issue 一 PR、逐个处理、优先级、删分支（AP-203/233）、commit title | `instruction.md` §0.1 |
| 23–32 | 私有仓库、token 带 username | `instruction.md` §0.1 + `github-api-cookbook.md` §0.1.1 |
| 34–38 | API 通道原因与禁止事项（AP-195） | `instruction.md` §0.1.1 + `dev-agent.md` §0.1.1 |
| 39–91 | 动作表、多文件改动、LF 归一、bash 示例、additions/deletions 复查 | `dev-agent.md` §0.1.1 + `github-api-cookbook.md` |
| 93–98 | `autoExecute` 开关、`false` → `待回复` + `[需要回复]` | `instruction.md` §0.1 |
| 100–147 | 8 状态顺序、英文/Category、列前置、中文状态名、状态更新、统计口径、禁止改 `Closed` | `instruction.md` §0.1 矩阵与硬约束；列配置前置见 `test-agent.md` §0.1.6 |
| 149–164 | 每 5 秒检查（AP-285）、依赖优先（AP-324） | `instruction.md` §0.1.2 / §0.1.2.1 + `dev-agent.md` 同名节 |
| 166–202 | 批次发布、触发条件、单批上限、Release 工单、失败回滚、hotfix、效果度量（AP-298/326/328） | `instruction.md` §0.1.3 + `release-agent.md` §0.1.3 |
| 204–213 | 发布职责交接（修复 Agent 到 PR 合并为止） | `instruction.md` §0.1.5 |
| 215–232 | 正式环境验证、轮询、占位、通过/不通过模板、互斥（AP-363） | `instruction.md` §0.1.6 + `test-agent.md` §0.1.6 |
| 234–247 | 多 Agent 并发、CAS 领单、占用自检、写前复核、互斥（AP-313） | `instruction.md` §0.1.4 + `dev-agent.md` §0.1.4 |
| 249–300 | 顺序铁律、description 禁令、多行格式、换行/HTML/链接/UTF-8、URL 格式 | `instruction.md` §0.1 三段交棒 + §0.2 + `comment-and-evidence.md` §0.2 |
| 302–307 | 性能对比报告（AP-318） | `instruction.md` §0.2.1 + `dev-agent.md` §0.2.1 |
| 309–322 | 自动 UI 测试与 Test Evidence | `instruction.md` §0.3 + `comment-and-evidence.md` §0.3 |
| 324–352 | MCP 交互规范、端点、握手、常用工具、收尾校验、附件例外（AP-189/185） | `instruction.md` §0.4 |
| 354–379 | 项目概览、评论身份标记、Agent 处理日志、心跳上报与项目角色（AP-131/220/281/364） | `instruction.md` 同名章节 |

## 去重说明

职责边界原在 §0.1 状态表、§0.1.3/5/6、§0.2 顺序铁律各复述一遍（`Release Agent` 56 次、`待发布` 48 次、`待测试` 45 次），现收敛为入口 §0.1「8 状态 × 角色唯一矩阵」+「三段交棒」；发布互斥、删分支规则同样合并为入口硬约束 + 单份细则；原 Mermaid 速览图曾由矩阵替代；AP-368 起在入口 §0.1 矩阵前恢复**精简版**速览图（仅作导读，不新增义务，与矩阵或文字条款冲突时以矩阵与文字条款为准）。
