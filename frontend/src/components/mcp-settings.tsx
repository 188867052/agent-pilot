import { useMemo } from "react";

/** AP-158：设置页「MCP」菜单，说明 Agent 如何通过 MCP（Model Context Protocol）与 Agent Pilot 交互。 */
const TOOLS: { group: string; name: string; description: string }[] = [
  { group: "查询", name: "whoami", description: "查看当前 MCP 登录身份与可访问的项目列表。" },
  { group: "查询", name: "list_projects", description: "列出可见项目及其角色、各状态数量统计。" },
  { group: "查询", name: "get_project", description: "查看项目详情：工作流列（含列 id）、成员与我的角色。" },
  { group: "查询", name: "get_board", description: "查看看板：按工作流列分组的 issue 卡片。" },
  { group: "查询", name: "list_issues", description: "按关键词、类型、优先级、状态列、迭代、负责人筛选并分页查询 issue。" },
  { group: "查询", name: "get_issue", description: "按 issueKey 或 issueId 查看 issue 详情与评论、附件。" },
  { group: "查询", name: "list_comments", description: "查看 issue 的全部评论。" },
  { group: "查询", name: "list_sprints", description: "列出项目迭代及其状态与完成度统计。" },
  { group: "查询", name: "get_dashboard", description: "查看项目仪表盘统计。" },
  { group: "查询", name: "list_issue_history", description: "查看 issue 的变更历史。" },
  { group: "写入", name: "create_issue", description: "在指定项目创建 issue。" },
  { group: "写入", name: "update_issue", description: "按需修改 issue 字段，只更新显式传入的字段。" },
  { group: "写入", name: "move_issue", description: "把 issue 移动到指定状态列，可调整列内顺序。" },
  { group: "写入", name: "add_comment", description: "在 issue 下追加一条评论。" }
];

const DEFAULT_ORIGIN = "http://122.51.32.81:8082";

export default function McpSettings() {
  const origin = typeof window === "undefined" ? DEFAULT_ORIGIN : window.location.origin;
  const endpoint = origin + "/api/mcp";

  const clientConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "agent-pilot": {
              type: "http",
              url: endpoint,
              headers: { Authorization: "Bearer <accessToken>" }
            }
          }
        },
        null,
        2
      ),
    [endpoint]
  );

  const verifyCommand =
    "curl -s -X POST " + endpoint + " \\\n" +
    "  -H \"Authorization: Bearer $TOKEN\" -H \"Content-Type: application/json\" \\\n" +
    "  -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\",\"params\":{}}'";

  return (
    <section className="panel nav-settings-panel mcp-settings" id="settings-mcp" aria-label="MCP">
      <div className="api-performance-heading">
        <div>
          <h2>MCP 服务（Agent 接入）</h2>
          <p className="muted">
            Agent Pilot 内置 MCP（Model Context Protocol）服务端，Agent 可通过 MCP 工具直接读取与操作项目、看板、issue 与评论。
          </p>
        </div>
      </div>

      <div className="table-wrap">
        <table className="all-issues-table" aria-label="MCP 服务信息">
          <thead>
            <tr>
              <th>项目</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>端点</strong></td>
              <td><code>{endpoint}</code>（Streamable HTTP，JSON-RPC 2.0）</td>
            </tr>
            <tr>
              <td><strong>认证</strong></td>
              <td>与 REST API 相同的 <code>Authorization: Bearer &lt;accessToken&gt;</code>，工具以 token 所属用户身份执行</td>
            </tr>
            <tr>
              <td><strong>权限</strong></td>
              <td>遵循项目角色（Viewer &lt; Member &lt; Admin），只读工具任意角色可用，写入工具需要 Member 及以上</td>
            </tr>
            <tr>
              <td><strong>协议方法</strong></td>
              <td>
                <code>initialize</code>、<code>ping</code>、<code>tools/list</code>、<code>tools/call</code>；
                支持批量请求，通知类消息返回 202，<code>GET</code> / <code>DELETE</code> 返回 405。
                服务端只实现真实的 tools 能力，<code>resources/*</code> 与 <code>prompts/*</code> 等未实现方法返回 -32601 Method not found，不提供空壳占位结果
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>可用工具</h3>
        <span className="muted">共 {TOOLS.length} 个</span>
      </div>
      <div className="table-wrap">
        <table className="all-issues-table" aria-label="MCP 工具">
          <thead>
            <tr>
              <th>工具</th>
              <th>类型</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {TOOLS.map((tool) => (
              <tr key={tool.name}>
                <td><code>{tool.name}</code></td>
                <td>{tool.group}</td>
                <td>{tool.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>MCP 客户端配置</h3>
        <span className="muted">支持 HTTP MCP 的客户端可直接接入</span>
      </div>
      <pre className="mcp-settings-code" aria-label="MCP 客户端配置示例"><code>{clientConfig}</code></pre>

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>快速验证</h3>
        <span className="muted">拿到 accessToken 后可直接调用</span>
      </div>
      <pre className="mcp-settings-code" aria-label="MCP 快速验证命令"><code>{verifyCommand}</code></pre>
    </section>
  );
}
