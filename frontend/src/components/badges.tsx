import { ISSUE_TYPE_GLYPH, ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "../lib/enums";
import type { IssuePriority, IssueType } from "../lib/types";

const PRIORITY_GLYPH: Record<IssuePriority, string> = {
  Lowest: "▼▼",
  Low: "▼",
  Medium: "■",
  High: "▲",
  Highest: "▲▲"
};

export function TypeBadge({ type, compact = false }: { type: IssueType; compact?: boolean }) {
  return (
    <span className={`type-badge type-${type.toLowerCase()}`} title={ISSUE_TYPE_LABEL[type]}>
      <span aria-hidden="true">{ISSUE_TYPE_GLYPH[type]}</span>
      {compact ? null : <span>{ISSUE_TYPE_LABEL[type]}</span>}
    </span>
  );
}

export function PriorityBadge({ priority, compact = false }: { priority: IssuePriority; compact?: boolean }) {
  return (
    <span className={`priority-badge priority-${priority.toLowerCase()}`} title={`优先级：${PRIORITY_LABEL[priority]}`}>
      <span aria-hidden="true">{PRIORITY_GLYPH[priority]}</span>
      {compact ? null : <span>{PRIORITY_LABEL[priority]}</span>}
    </span>
  );
}

export function StatusChip({ name, category }: { name: string; category: string }) {
  return <span className={`status-chip status-${category.toLowerCase()}`}>{name}</span>;
}
