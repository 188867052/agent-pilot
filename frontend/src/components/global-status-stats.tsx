import { memo, useMemo } from "react";
import { Link } from "react-router-dom";
import { useProjects } from "../hooks/use-project-data";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";

export type StatIconKind = "todo" | "progress" | "done" | "close" | "members";

/** AP-315：状态统计图标为纯展示叶子组件，memo 化避免顶栏轮询时重复渲染。 */
export const StatIcon = memo(function StatIcon({ kind }: { kind: StatIconKind }) {
  if (kind === "todo") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />
      </svg>
    );
  }
  if (kind === "progress") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 4.5V8l2.5 1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "done") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="m5.2 8.2 1.9 1.9 3.7-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "close") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.2" y="2.8" width="11.6" height="3" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path
          d="M3.4 5.8v6.3c0 .6.5 1.1 1.1 1.1h7c.6 0 1.1-.5 1.1-1.1V5.8M6.3 9.3h3.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6" cy="5.5" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M2.2 13c.4-2.2 1.8-3.4 3.8-3.4s3.4 1.2 3.8 3.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M10.6 3.4a2.1 2.1 0 0 1 0 4.1M11.4 9.8c1.4.3 2.3 1.4 2.6 3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
});

/** AP-94 返工：全站每个页面顶部均显示全项目 TODO / In Progress / Done 汇总与 icon。 */
const GlobalStatusStats = memo(function GlobalStatusStats() {
  const { data: projects } = useProjects();
  const statusConfig = useStatusConfig();
  const totals = useMemo(() => {
    const rows = projects ?? [];
    return {
      todo: rows.reduce((sum, item) => sum + (item.todoCount ?? 0), 0),
      inProgress: rows.reduce((sum, item) => sum + (item.inProgressCount ?? 0), 0),
      waitingReply: rows.reduce((sum, item) => sum + (item.waitingReplyCount ?? 0), 0),
      pendingRelease: rows.reduce((sum, item) => sum + (item.pendingReleaseCount ?? 0), 0),
      testing: rows.reduce((sum, item) => sum + (item.testingCount ?? 0), 0),
      done: rows.reduce((sum, item) => sum + (item.doneCount ?? 0), 0),
    };
  }, [projects]);

  // AP-141 / AP-143 / AP-204: 全站状态显示统一走 resolveDisplayStatusLabel 单一入口。
  // AP-289: 显示哪几种状态由显示设置中的 statusConfig.statsEnabled 控制。
  const stats = [
    { key: "Todo", className: "stat-todo", icon: "todo" as StatIconKind, status: "Todo", total: totals.todo },
    {
      key: "InProgress",
      className: "stat-in-progress",
      icon: "progress" as StatIconKind,
      status: "In Progress",
      total: totals.inProgress,
    },
    {
      key: "WaitingReply",
      className: "stat-waiting-reply",
      icon: "progress" as StatIconKind,
      status: "Waiting Reply",
      total: totals.waitingReply,
    },
    {
      key: "PendingRelease",
      className: "stat-pending-release",
      icon: "progress" as StatIconKind,
      status: "Pending Release",
      total: totals.pendingRelease,
    },
    {
      key: "Testing",
      className: "stat-testing",
      icon: "progress" as StatIconKind,
      status: "Testing",
      total: totals.testing,
    },
    {
      key: "PendingReview",
      className: "stat-done",
      icon: "done" as StatIconKind,
      status: "Pending Verification",
      total: totals.done,
    },
  ] as const;

  return (
    <div className="global-stats" role="group" aria-label="全局状态统计">
      {/* AP-103: 点击各状态统计跳转全局列表并按该状态筛选（筛选值仍用后端列名） */}
      {stats
        .filter(
          (item) =>
            statusConfig.statsEnabled?.[item.key] !== false && !(statusConfig.statsHideZero && item.total === 0),
        )
        .map((item) => {
          const label = resolveDisplayStatusLabel(statusConfig, item.key);
          return (
            <Link
              key={item.key}
              className={item.className}
              to={`/issues?status=${encodeURIComponent(item.status)}`}
              title={`查看所有 ${label} 问题`}
            >
              <StatIcon kind={item.icon} /> {item.total} {label}
            </Link>
          );
        })}
    </div>
  );
});

export default GlobalStatusStats;
