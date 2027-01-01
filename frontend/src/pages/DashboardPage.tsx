import { Link, useParams } from "react-router-dom";
import { Avatar } from "../components/avatar";
import { DashIcon } from "../components/dash-icon";
import { useDashboard, useProject } from "../hooks/use-project-data";
import { ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "../lib/enums";
import { daysUntil, formatMonthDay } from "../lib/format";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

/** JIRA-36: 构造跳转到列表页并带上筛选参数的快捷链接。 */
function listHref(projectKey: string, params: Record<string, string | number> = {}): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    search.set(key, String(value));
  });
  const query = search.toString();
  return `/${projectKey}/list${query ? `?${query}` : ""}`;
}

export default function DashboardPage() {
  const { projectKey = "" } = useParams();
  const { data: project } = useProject(projectKey);
  const { data: dashboard, isLoading, error } = useDashboard(projectKey);
  const statusConfig = useStatusConfig();

  if (isLoading) return <p className="muted">正在统计…</p>;
  if (error) return <p className="form-error">{(error as Error).message}</p>;
  if (!dashboard) return null;

  const maxTrend = Math.max(1, ...dashboard.createdLast14Days.map((day) => day.count));
  const sprintRemaining = daysUntil(dashboard.activeSprint?.endDate);
  const sprintProgress = dashboard.activeSprint
    ? percentage(dashboard.activeSprint.done, dashboard.activeSprint.total)
    : 0;

  // 按列类别拆分未完成 / 已完成列，供 KPI 卡片跳转携带 columnIds。
  const openColumnIds = dashboard.byStatus
    .filter(
      (item) =>
        item.category === "Draft" ||
        item.category === "Todo" ||
        item.category === "InProgress" ||
        item.category === "WaitingReply" ||
        item.category === "PendingRelease" ||
        item.category === "Testing",
    )
    .map((item) => item.columnId)
    .join(",");
  const doneColumnIds = dashboard.byStatus
    .filter((item) => item.category === "PendingReview" || item.category === "Closed")
    .map((item) => item.columnId)
    .join(",");
  // 总问题：显式带全部状态列，既覆盖所有状态，也避免列表页恢复上次的筛选偏好。
  const allColumnIds = dashboard.byStatus.map((item) => item.columnId).join(",");

  return (
    <div className="dashboard-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">仪表盘</p>
          <h1>{project?.name ?? projectKey} 概览</h1>
          <p className="muted">按状态、类型、优先级与负责人统计当前项目的全部问题。</p>
        </div>
        <div className="completion-badge">
          <span className="completion-value">{Math.round(dashboard.completionRate * 100)}%</span>
          <span className="muted tiny completion-label">
            <DashIcon name="completion" size={13} boxSize={19} /> 完成率
          </span>
        </div>
      </section>

      <section className="kpi-grid">
        <Link className="kpi-card" to={listHref(projectKey, { columnIds: allColumnIds })} title="查看全部问题">
          <span className="muted kpi-label">
            <DashIcon name="total" /> 总问题
          </span>
          <strong>{dashboard.totalIssues}</strong>
        </Link>
        <Link className="kpi-card" to={listHref(projectKey, { columnIds: openColumnIds })} title="查看未完成问题">
          <span className="muted kpi-label">
            <DashIcon name="open" /> 未完成
          </span>
          <strong>{dashboard.openIssues}</strong>
        </Link>
        <Link className="kpi-card" to={listHref(projectKey, { columnIds: doneColumnIds })} title="查看已完成问题">
          <span className="muted kpi-label">
            <DashIcon name="done" /> 已完成
          </span>
          <strong>{dashboard.doneIssues}</strong>
        </Link>
        <Link className="kpi-card" to={listHref(projectKey, { unassigned: 1 })} title="查看未分配问题">
          <span className="muted kpi-label">
            <DashIcon name="unassigned" /> 未分配
          </span>
          <strong>{dashboard.unassignedIssues}</strong>
        </Link>
      </section>

      <div className="dashboard-grid">
        <section className="panel">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="status" /> 状态分布
            </h2>
            <span className="muted tiny">以看板列统计</span>
          </header>
          <ul className="bar-list">
            {dashboard.byStatus.map((item) => (
              <li key={item.columnId}>
                <div className="bar-label">
                  <Link to={listHref(projectKey, { columnIds: item.columnId })} title={`查看${item.name}的问题`}>
                    <span className={`column-dot category-${item.category.toLowerCase()}`} />{" "}
                    {resolveDisplayStatusLabel(statusConfig, item.category, item.name)}
                  </Link>
                  <strong>{item.count}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className={`bar-fill category-${item.category.toLowerCase()}`}
                    style={{ width: `${percentage(item.count, dashboard.totalIssues)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="priority" /> 优先级分布
            </h2>
          </header>
          <ul className="bar-list">
            {[...dashboard.byPriority].reverse().map((item) => (
              <li key={item.priority}>
                <div className="bar-label">
                  <Link
                    to={listHref(projectKey, { priorities: item.priority })}
                    title={`查看${PRIORITY_LABEL[item.priority]}优先级的问题`}
                  >
                    {PRIORITY_LABEL[item.priority]}
                  </Link>
                  <strong>{item.count}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className={`bar-fill priority-${item.priority.toLowerCase()}`}
                    style={{ width: `${percentage(item.count, dashboard.totalIssues)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="type" /> 类型分布
            </h2>
          </header>
          <ul className="bar-list">
            {dashboard.byType.map((item) => (
              <li key={item.type}>
                <div className="bar-label">
                  <Link
                    to={listHref(projectKey, { types: item.type })}
                    title={`查看${ISSUE_TYPE_LABEL[item.type]}类型的问题`}
                  >
                    {ISSUE_TYPE_LABEL[item.type]}
                  </Link>
                  <strong>{item.count}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className={`bar-fill type-${item.type.toLowerCase()}`}
                    style={{ width: `${percentage(item.count, dashboard.totalIssues)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="assignee" /> 负责人负载
            </h2>
          </header>
          <ul className="assignee-list">
            {dashboard.byAssignee.map((item) => (
              <li key={item.userId ?? "unassigned"}>
                <Avatar
                  user={
                    item.userId == null
                      ? null
                      : { displayName: item.name, email: item.email ?? undefined, avatarColor: item.avatarColor }
                  }
                  size={24}
                />
                <Link
                  className="assignee-name"
                  to={
                    item.userId == null
                      ? listHref(projectKey, { unassigned: 1 })
                      : listHref(projectKey, { assigneeIds: item.userId })
                  }
                  title={`查看${item.name}负责的问题`}
                >
                  {item.name}
                </Link>
                <div className="bar-track slim">
                  <div
                    className="bar-fill neutral"
                    style={{ width: `${percentage(item.count, dashboard.totalIssues)}%` }}
                  />
                </div>
                <strong>{item.count}</strong>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel wide">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="trend" /> 最近 14 天新建问题
            </h2>
            <span className="muted tiny">按天统计</span>
          </header>
          <div className="trend-chart">
            {/* AP-207 打回：revert 卡片标题链接，改为每根柱子可点击跳转当天新建问题的列表（From/To 范围筛选） */}
            {dashboard.createdLast14Days.map((day) => (
              <Link
                key={day.date}
                to={listHref(projectKey, { from: day.date, to: day.date })}
                className="trend-column"
                title={`${day.date}：${day.count} 个新建问题，点击查看当天列表`}
              >
                <span className="trend-value">{day.count > 0 ? day.count : ""}</span>
                <div className="trend-bar" style={{ height: `${Math.max(4, (day.count / maxTrend) * 100)}%` }} />
                <span className="trend-label">{day.date.slice(5)}</span>
              </Link>
            ))}
          </div>
        </section>

        <section className="panel">
          <header className="panel-header">
            <h2 className="panel-title">
              <DashIcon name="sprint" /> 进行中的迭代
            </h2>
          </header>
          {dashboard.activeSprint ? (
            <div className="sprint-progress">
              <h3>
                <Link to={listHref(projectKey, { sprintIds: dashboard.activeSprint.id })} title="查看该迭代的问题">
                  {dashboard.activeSprint.name}
                </Link>
              </h3>
              <p className="muted tiny">
                截止 {formatMonthDay(dashboard.activeSprint.endDate)}
                {sprintRemaining != null ? ` · 剩 ${sprintRemaining} 天` : ""}
              </p>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${sprintProgress}%` }} />
              </div>
              <div className="sprint-progress-facts">
                <span>
                  {dashboard.activeSprint.done}/{dashboard.activeSprint.total} 完成
                </span>
                <span>
                  {dashboard.activeSprint.donePoints}/{dashboard.activeSprint.totalPoints} 故事点
                </span>
              </div>
            </div>
          ) : (
            <p className="muted">当前没有进行中的迭代，可以去 Backlog 开始一个。</p>
          )}
        </section>
      </div>
    </div>
  );
}
