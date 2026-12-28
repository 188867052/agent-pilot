import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useProjects } from "../hooks/use-project-data";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";

export type StatIconKind = "todo" | "progress" | "done" | "close" | "members";

export function StatIcon({ kind }: { kind: StatIconKind }) {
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
        <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "done") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="m5.2 8.2 1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "close") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.2" y="2.8" width="11.6" height="3" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M3.4 5.8v6.3c0 .6.5 1.1 1.1 1.1h7c.6 0 1.1-.5 1.1-1.1V5.8M6.3 9.3h3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6" cy="5.5" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2.2 13c.4-2.2 1.8-3.4 3.8-3.4s3.4 1.2 3.8 3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.6 3.4a2.1 2.1 0 0 1 0 4.1M11.4 9.8c1.4.3 2.3 1.4 2.6 3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** AP-94 返工：全站每个页面顶部均显示全项目 TODO / In Progress / Done 汇总与 icon。 */
export default function GlobalStatusStats() {
  const { data: projects } = useProjects();
  const statusConfig = useStatusConfig();
  const totals = useMemo(() => {
    const rows = projects ?? [];
    return {
      todo: rows.reduce((sum, item) => sum + (item.todoCount ?? 0), 0),
      inProgress: rows.reduce((sum, item) => sum + (item.inProgressCount ?? 0), 0),
      waitingReply: rows.reduce((sum, item) => sum + (item.waitingReplyCount ?? 0), 0),
      pendingRelease: rows.reduce((sum, item) => sum + (item.pendingReleaseCount ?? 0), 0),
      done: rows.reduce((sum, item) => sum + (item.doneCount ?? 0), 0)
    };
  }, [projects]);

  // AP-141 / AP-143 / AP-204: 全站状态显示统一走 resolveDisplayStatusLabel 单一入口。
  const todoLabel = resolveDisplayStatusLabel(statusConfig, "Todo");
  const progressLabel = resolveDisplayStatusLabel(statusConfig, "InProgress");
  const waitingLabel = resolveDisplayStatusLabel(statusConfig, "WaitingReply");
  const releaseLabel = resolveDisplayStatusLabel(statusConfig, "PendingRelease");
  const doneLabel = resolveDisplayStatusLabel(statusConfig, "PendingReview");

  return (
    <div className="global-stats" aria-label="全局状态统计">
      {/* AP-103: 点击各状态统计跳转全局列表并按该状态筛选（筛选值仍用后端列名） */}
      <Link className="stat-todo" to={`/issues?status=${encodeURIComponent("Todo")}`} title={`查看所有 ${todoLabel} 问题`}>
        <StatIcon kind="todo" /> {totals.todo} {todoLabel}
      </Link>
      <Link className="stat-in-progress" to={`/issues?status=${encodeURIComponent("In Progress")}`} title={`查看所有 ${progressLabel} 问题`}>
        <StatIcon kind="progress" /> {totals.inProgress} {progressLabel}
      </Link>
      <Link className="stat-waiting-reply" to={`/issues?status=${encodeURIComponent("Waiting Reply")}`} title={`查看所有 ${waitingLabel} 问题`}>
        <StatIcon kind="progress" /> {totals.waitingReply} {waitingLabel}
      </Link>
      <Link className="stat-pending-release" to={`/issues?status=${encodeURIComponent("Pending Release")}`} title={`查看所有 ${releaseLabel} 问题`}>
        <StatIcon kind="progress" /> {totals.pendingRelease} {releaseLabel}
      </Link>
      <Link className="stat-done" to={`/issues?status=${encodeURIComponent("Pending Verification")}`} title={`查看所有 ${doneLabel} 问题`}>
        <StatIcon kind="done" /> {totals.done} {doneLabel}
      </Link>
    </div>
  );
}
