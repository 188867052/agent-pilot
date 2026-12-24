import { ISSUE_TYPE_GLYPH, ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "../lib/enums";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ColumnCategory, IssuePriority, IssueType } from "../lib/types";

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

export function StatusChip({ name, category }: { name: string; category: ColumnCategory }) {
  // AP-163: 列表状态徽章使用中文展示；AP-141: 设置里配置了显示文字时优先使用配置文字。
  const config = useStatusConfig();
  return <span className={`status-chip status-${category.toLowerCase()}`}>{resolveDisplayStatusLabel(config, category, name)}</span>;
}
