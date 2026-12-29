import type { IssuePriority, IssueType } from "../../lib/types";

/** AP-306：IssuePage 表单状态（从原大组件抽出的共享类型）。 */
export interface FormState {
  title: string;
  description: string;
  type: IssueType;
  priority: IssuePriority;
  columnId: number | "";
  sprintId: number | "";
  assigneeId: number | "";
  storyPoints: string;
  dueDate: string;
  autoExecute: boolean;
}
