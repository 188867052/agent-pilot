# 10. 附录

### 10.1 状态映射速查

| category | 后端列名（默认） | 默认中文 | MCP `columnName` 可用值（大小写不敏感） |
| --- | --- | --- | --- |
| Draft | Draft | 草稿 | Draft / 草稿 |
| Todo | Todo | 待办 | Todo / To Do / 待办 |
| InProgress | In Progress | 进行中 | In Progress / 进行中 |
| WaitingReply | Waiting Reply | 待回复 | Waiting Reply / 待回复 / 等待回复 |
| PendingRelease | Pending Release | 待发布 | Pending Release / 待发布 |
| PendingReview | Pending Verification | 待验收 | Pending Verification / Pending Review / Done / 待验收 / 待验证 |
| Closed | Closed | 已关闭 | Closed / 已关闭 |

### 10.2 环境地址

| 服务 | 地址 |
| --- | --- |
| Agent Pilot 站点 / REST / MCP | <https://117.62.207.234:8482>（MCP：`/api/mcp`，健康检查：`/api/health`） |
| 统一 SSO | <https://117.62.207.234:8483> |
| Folio 文档站 | <http://117.62.207.234:8085> / <https://117.62.207.234:8485> |
| 代码仓库 | <https://github.com/188867052/agent-pilot> |
| API 文档（Swagger） | <https://117.62.207.234:8482/swagger> |

### 10.3 相关文档

- `docs/AP-199-mcp-optimization.md`：MCP 性能优化
- `docs/AP-211-agent-management-research.md`：Agent 管理模块调研与实现
- `docs/AP-213-mcp-claim-contention.md`：MCP 领取并发与防抢单
- `docs/AP-235-mcp-workflow-rules.md`：MCP 工作流规则
- `docs/AP-244-multi-agent-concurrency.md`：多 Agent 并发与死锁风险
- `docs/AP-249-incremental-update.md`：增量发布方案
- `docs/AP-253-data-persistence-audit.md`：数据落库审计
- `docs/AP-283-waiting-reply-status.md`：待回复状态
- `docs/AP-296-optimization-report.md`：五方向优化调研报告
- `README.md`：项目快速开始与 MCP 接入摘要
