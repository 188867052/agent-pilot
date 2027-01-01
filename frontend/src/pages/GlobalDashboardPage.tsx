import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { Avatar } from "../components/avatar";
import { DashIcon } from "../components/dash-icon";
import GlobalHeaderCenter from "../components/global-header-center";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "../lib/enums";
import { formatMonthDay } from "../lib/format";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ColumnCategory, Dashboard } from "../lib/types";

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

function listHref(params: Record<string, string | number> = {}): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    search.set(key, String(value));
  });
  const query = search.toString();
  return `/issues${query ? `?${query}` : ""}`;
}

/** AP-89 返工: 未选择项目时的全局仪表盘，汇总全部项目的统计数据。 */
export default function GlobalDashboardPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects } = useProjects();
  const statusConfig = useStatusConfig();
  const projectKeys = useMemo(() => (projects ?? []).map((item) => item.key), [projects]);
  const results = useQueries({
    queries: projectKeys.map((key) => ({
      queryKey: [...projectQueryKey(key), "dashboard"],
      queryFn: () => apiRequest<Dashboard>(`/projects/${key}/dashboard`),
      enabled: Boolean(key),
    })),
  });

  const loading = results.some((item) => item.isLoading);
  const failed = results.find((item) => item.isError);
  const dashboards = useMemo(
    () => results.map((item) => item.data).filter((item): item is Dashboard => Boolean(item)),
    [results],
  );

  const summary = useMemo(() => {
    const byStatus = new Map<string, { columnId: number; name: string; category: ColumnCategory; count: number }>();
    const byPriority = new Map<string, { priority: string; count: number }>();
    const byType = new Map<string, { type: string; count: number }>();
    const byAssignee = new Map<
      string,
      { userId: number | null; name: string; email: string | null; avatarColor: string; count: number }
    >();
    const byDay = new Map<string, number>();
    const activeSprints: Array<{
      projectKey: string;
      name: string;
      total: number;
      done: number;
      totalPoints: number;
      donePoints: number;
      endDate: string | null;
    }> = [];
    let totalIssues = 0;
    let openIssues = 0;
    let doneIssues = 0;
    let unassignedIssues = 0;

    dashboards.forEach((dashboard, index) => {
      totalIssues += dashboard.totalIssues;
      openIssues += dashboard.openIssues;
      doneIssues += dashboard.doneIssues;
      unassignedIssues += dashboard.unassignedIssues;
      dashboard.byStatus.forEach((item) => {
        const key = `${item.name}|${item.category}`;
        const current = byStatus.get(key) ?? {
          columnId: item.columnId,
          name: item.name,
          category: item.category,
          count: 0,
        };
        current.count += item.count;
        byStatus.set(key, current);
      });
      dashboard.byPriority.forEach((item) => {
        const current = byPriority.get(item.priority) ?? { priority: item.priority, count: 0 };
        current.count += item.count;
        byPriority.set(item.priority, current);
      });
      dashboard.byType.forEach((item) => {
        const current = byType.get(item.type) ?? { type: item.type, count: 0 };
        current.count += item.count;
        byType.set(item.type, current);
      });
      dashboard.byAssignee.forEach((item) => {
        const key = item.userId == null ? "unassigned" : String(item.userId);
        const current = byAssignee.get(key) ?? {
          userId: item.userId,
          name: item.name,
          email: item.email,
          avatarColor: item.avatarColor,
          count: 0,
        };
        current.count += item.count;
        byAssignee.set(key, current);
      });
      dashboard.createdLast14Days.forEach((day) => {
        byDay.set(day.date, (byDay.get(day.date) ?? 0) + day.count);
      });
      if (dashboard.activeSprint) {
        activeSprints.push({ projectKey: projectKeys[index], ...dashboard.activeSprint });
      }
    });

    return {
      totalIssues,
      openIssues,
      doneIssues,
      unassignedIssues,
      completionRate: totalIssues === 0 ? 0 : doneIssues / totalIssues,
      byStatus: [...byStatus.values()].sort((a, b) => a.columnId - b.columnId),
      byPriority: [...byPriority.values()],
      byType: [...byType.values()],
      byAssignee: [...byAssignee.values()].sort((a, b) => b.count - a.count),
      createdLast14Days: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
      activeSprints,
    };
  }, [dashboards, projectKeys]);

  const maxTrend = Math.max(1, ...summary.createdLast14Days.map((day) => day.count));
  const openStatusNames = summary.byStatus
    .filter(
      (item) =>
        item.category === "Draft" ||
        item.category === "Todo" ||
        item.category === "InProgress" ||
        item.category === "WaitingReply" ||
        item.category === "PendingRelease" ||
        item.category === "Testing",
    )
    .map((item) => item.name)
    .join(",");
  const doneStatusNames = summary.byStatus
    .filter((item) => item.category === "PendingReview" || item.category === "Closed")
    .map((item) => item.name)
    .join(",");
  const allStatusNames = summary.byStatus.map((item) => item.name).join(",");

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
        </div>
        <GlobalHeaderCenter />
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <div className="dashboard-page">
          <section className="page-heading compact">
            <div>
              <p className="eyebrow">全局仪表盘</p>
              <h1>所有项目概览</h1>
              <p className="muted">按状态、类型、优先级与负责人统计全部项目的全部问题。</p>
            </div>
            <div className="completion-badge">
              <span className="completion-value">{Math.round(summary.completionRate * 100)}%</span>
              <span className="muted tiny completion-label">
                <DashIcon name="completion" size={13} boxSize={19} /> 完成率
              </span>
            </div>
          </section>

          {loading ? <p className="muted">正在统计…</p> : null}
          {failed ? <p className="form-error">{(failed.error as Error).message}</p> : null}

          <section className="kpi-grid">
            <Link className="kpi-card" to={listHref({ statuses: allStatusNames })} title="查看全部问题">
              <span className="muted kpi-label">
                <DashIcon name="total" /> 总问题
              </span>
              <strong>{summary.totalIssues}</strong>
            </Link>
            <Link className="kpi-card" to={listHref({ statuses: openStatusNames })} title="查看未完成问题">
              <span className="muted kpi-label">
                <DashIcon name="open" /> 未完成
              </span>
              <strong>{summary.openIssues}</strong>
            </Link>
            <Link className="kpi-card" to={listHref({ statuses: doneStatusNames })} title="查看已完成问题">
              <span className="muted kpi-label">
                <DashIcon name="done" /> 已完成
              </span>
              <strong>{summary.doneIssues}</strong>
            </Link>
            <Link className="kpi-card" to={listHref({ unassigned: 1 })} title="查看未分配问题">
              <span className="muted kpi-label">
                <DashIcon name="unassigned" /> 未分配
              </span>
              <strong>{summary.unassignedIssues}</strong>
            </Link>
          </section>

          <div className="dashboard-grid">
            <section className="panel">
              <header className="panel-header">
                <h2 className="panel-title">
                  <DashIcon name="status" /> 状态分布
                </h2>
                <span className="muted tiny">汇总全部项目列</span>
              </header>
              <ul className="bar-list">
                {summary.byStatus.map((item) => (
                  <li key={`${item.name}-${item.category}`}>
                    <div className="bar-label">
                      <Link to={listHref({ statuses: item.name })} title={`查看${item.name}的问题`}>
                        <span className={`column-dot category-${item.category.toLowerCase()}`} />{" "}
                        {resolveDisplayStatusLabel(statusConfig, item.category, item.name)}
                      </Link>
                      <strong>{item.count}</strong>
                    </div>
                    <div className="bar-track">
                      <div
                        className={`bar-fill category-${item.category.toLowerCase()}`}
                        style={{ width: `${percentage(item.count, summary.totalIssues)}%` }}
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
                {[...summary.byPriority].reverse().map((item) => (
                  <li key={item.priority}>
                    <div className="bar-label">
                      <Link to={listHref({ priorities: item.priority })}>
                        {PRIORITY_LABEL[item.priority as keyof typeof PRIORITY_LABEL] ?? item.priority}
                      </Link>
                      <strong>{item.count}</strong>
                    </div>
                    <div className="bar-track">
                      <div
                        className={`bar-fill priority-${item.priority.toLowerCase()}`}
                        style={{ width: `${percentage(item.count, summary.totalIssues)}%` }}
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
                {summary.byType.map((item) => (
                  <li key={item.type}>
                    <div className="bar-label">
                      <Link to={listHref({ types: item.type })}>
                        {ISSUE_TYPE_LABEL[item.type as keyof typeof ISSUE_TYPE_LABEL] ?? item.type}
                      </Link>
                      <strong>{item.count}</strong>
                    </div>
                    <div className="bar-track">
                      <div
                        className={`bar-fill type-${item.type.toLowerCase()}`}
                        style={{ width: `${percentage(item.count, summary.totalIssues)}%` }}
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
                {summary.byAssignee.map((item) => (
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
                      to={item.userId == null ? listHref({ unassigned: 1 }) : listHref({ assignees: item.name })}
                    >
                      {item.name}
                    </Link>
                    <div className="bar-track slim">
                      <div
                        className="bar-fill neutral"
                        style={{ width: `${percentage(item.count, summary.totalIssues)}%` }}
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
                <span className="muted tiny">按天汇总</span>
              </header>
              <div className="trend-chart">
                {/* AP-207 打回：revert 卡片标题链接，改为每根柱子可点击跳转当天新建问题的列表（From/To 范围筛选） */}
                {summary.createdLast14Days.map((day) => (
                  <Link
                    key={day.date}
                    to={listHref({ from: day.date, to: day.date })}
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
              {summary.activeSprints.length === 0 ? (
                <p className="muted">当前没有进行中的迭代，可以去项目 Backlog 开始一个。</p>
              ) : (
                <ul className="global-sprint-list">
                  {summary.activeSprints.map((sprint) => (
                    <li key={`${sprint.projectKey}-${sprint.name}`} className="sprint-progress">
                      <h3>
                        <Link to={`/${sprint.projectKey}/backlog`} title="查看该项目迭代">
                          {sprint.projectKey} · {sprint.name}
                        </Link>
                      </h3>
                      <p className="muted tiny">截止 {sprint.endDate ? formatMonthDay(sprint.endDate) : "未设置"}</p>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${percentage(sprint.done, sprint.total)}%` }} />
                      </div>
                      <div className="sprint-progress-facts">
                        <span>
                          {sprint.done}/{sprint.total} 完成
                        </span>
                        <span>
                          {sprint.donePoints}/{sprint.totalPoints} 故事点
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
