import { useParams } from "react-router-dom";
import { useDashboard, useProject } from "../hooks/use-project-data";
import { CATEGORY_LABEL, ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "../lib/enums";
import { daysUntil, formatMonthDay } from "../lib/format";
import { Avatar } from "../components/avatar";

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

export default function DashboardPage() {
  const { projectKey = "" } = useParams();
  const { data: project } = useProject(projectKey);
  const { data: dashboard, isLoading, error } = useDashboard(projectKey);

  if (isLoading) return <p className="muted">正在统计…</p>;
  if (error) return <p className="form-error">{(error as Error).message}</p>;
  if (!dashboard) return null;

  const maxTrend = Math.max(1, ...dashboard.createdLast14Days.map((day) => day.count));
  const sprintRemaining = daysUntil(dashboard.activeSprint?.endDate);
  const sprintProgress = dashboard.activeSprint
    ? percentage(dashboard.activeSprint.done, dashboard.activeSprint.total)
    : 0;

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
          <span className="muted tiny">完成率</span>
        </div>
      </section>

      <section className="kpi-grid">
        <article className="kpi-card">
          <span className="muted">总问题</span>
          <strong>{dashboard.totalIssues}</strong>
        </article>
        <article className="kpi-card">
          <span className="muted">未完成</span>
          <strong>{dashboard.openIssues}</strong>
        </article>
        <article className="kpi-card">
          <span className="muted">已完成</span>
          <strong>{dashboard.doneIssues}</strong>
        </article>
        <article className="kpi-card">
          <span className="muted">未分配</span>
          <strong>{dashboard.unassignedIssues}</strong>
        </article>
      </section>

      <div className="dashboard-grid">
        <section className="panel">
          <header className="panel-header">
            <h2>状态分布</h2>
            <span className="muted tiny">以看板列统计</span>
          </header>
          <ul className="bar-list">
            {dashboard.byStatus.map((item) => (
              <li key={item.columnId}>
                <div className="bar-label">
                  <span>
                    <span className={`column-dot category-${item.category.toLowerCase()}`} /> {item.name}
                    <span className="muted tiny"> · {CATEGORY_LABEL[item.category]}</span>
                  </span>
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
            <h2>优先级分布</h2>
          </header>
          <ul className="bar-list">
            {[...dashboard.byPriority].reverse().map((item) => (
              <li key={item.priority}>
                <div className="bar-label">
                  <span>{PRIORITY_LABEL[item.priority]}</span>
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
            <h2>类型分布</h2>
          </header>
          <ul className="bar-list">
            {dashboard.byType.map((item) => (
              <li key={item.type}>
                <div className="bar-label">
                  <span>{ISSUE_TYPE_LABEL[item.type]}</span>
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
            <h2>负责人负载</h2>
          </header>
          <ul className="assignee-list">
            {dashboard.byAssignee.map((item) => (
              <li key={item.userId ?? "unassigned"}>
                <Avatar user={item.userId == null ? null : { displayName: item.name, avatarColor: item.avatarColor }} size={24} />
                <span className="assignee-name">{item.name}</span>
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
            <h2>最近 14 天新建问题</h2>
            <span className="muted tiny">按天统计</span>
          </header>
          <div className="trend-chart">
            {dashboard.createdLast14Days.map((day) => (
              <div key={day.date} className="trend-column" title={`${day.date}：${day.count} 个`}>
                <span className="trend-value">{day.count > 0 ? day.count : ""}</span>
                <div className="trend-bar" style={{ height: `${Math.max(4, (day.count / maxTrend) * 100)}%` }} />
                <span className="trend-label">{day.date.slice(5)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel">
          <header className="panel-header">
            <h2>进行中的迭代</h2>
          </header>
          {dashboard.activeSprint ? (
            <div className="sprint-progress">
              <h3>{dashboard.activeSprint.name}</h3>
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
