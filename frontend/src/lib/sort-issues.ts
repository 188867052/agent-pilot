import { PRIORITIES } from "./enums";
import type { IssuePriority, IssueSummary } from "./types";

/** 列表页可按列排序的字段。 */
export type SortField = "project" | "key" | "title" | "type" | "column" | "priority" | "assignee" | "points" | "updated";

export const SORT_FIELDS: SortField[] = [
  "project",
  "key",
  "title",
  "type",
  "column",
  "priority",
  "assignee",
  "points",
  "updated"
];

/** 各列首次点击时的默认方向：文本列升序，数值/时间列降序。 */
export const DEFAULT_SORT_DIRECTION: Record<SortField, "asc" | "desc"> = {
  project: "asc",
  key: "asc",
  title: "asc",
  type: "asc",
  column: "asc",
  priority: "desc",
  assignee: "asc",
  points: "desc",
  updated: "desc"
};

const PRIORITY_RANK: Record<IssuePriority, number> = PRIORITIES.reduce(
  (acc, priority, index) => ({ ...acc, [priority]: index }),
  {} as Record<IssuePriority, number>
);

function compareText(a: string, b: string): number {
  return a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" });
}

/** 空值排在末尾，其余按文本比较。 */
function compareNullableText(a: string | null | undefined, b: string | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return compareText(a, b);
}

/** 空值排在末尾，其余按数值比较。 */
function compareNullableNumber(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** 升序比较两个 issue 在指定字段上的值；相同值时按 key 兜底，保证顺序稳定。 */
export function compareIssues(
  a: IssueSummary & { projectKey?: string },
  b: IssueSummary & { projectKey?: string },
  field: SortField
): number {
  let result = 0;
  switch (field) {
    case "project":
      result = compareText(a.projectKey ?? a.key.split("-")[0], b.projectKey ?? b.key.split("-")[0]);
      break;
    case "type":
      result = compareText(a.type, b.type);
      break;
    case "key":
      result = compareText(a.key, b.key);
      break;
    case "title":
      result = compareText(a.title, b.title);
      break;
    case "column":
      result = a.columnId - b.columnId;
      break;
    case "priority":
      result = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      break;
    case "assignee":
      result = compareNullableText(a.assignee?.displayName, b.assignee?.displayName);
      break;
    case "points":
      result = compareNullableNumber(a.storyPoints, b.storyPoints);
      break;
    case "updated":
      result = compareText(a.updatedAtUtc, b.updatedAtUtc);
      break;
  }
  return result || compareText(a.key, b.key);
}

/** 返回排序后的新数组，不修改入参。 */
export function sortIssues<T extends IssueSummary & { projectKey?: string }>(
  issues: T[],
  field: SortField | null,
  direction: "asc" | "desc"
): T[] {
  if (!field || issues.length === 0) return issues;
  const factor = direction === "desc" ? -1 : 1;
  return [...issues].sort((a, b) => compareIssues(a, b, field) * factor);
}
