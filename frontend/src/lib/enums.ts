import type {
  ColumnCategory,
  IssuePriority,
  IssueType,
  ProjectRole,
  SprintState
} from "./types";

export const ISSUE_TYPES: IssueType[] = ["Task", "Bug", "Story", "Epic", "SubTask"];

export const ISSUE_TYPE_LABEL: Record<IssueType, string> = {
  Task: "任务",
  Bug: "缺陷",
  Story: "故事",
  Epic: "史诗",
  SubTask: "子任务"
};

/** 类型图标的形状字符（不引入图标库，保持包体积）。 */
export const ISSUE_TYPE_GLYPH: Record<IssueType, string> = {
  Task: "◆",
  Bug: "●",
  Story: "▣",
  Epic: "✚",
  SubTask: "▸"
};

export const PRIORITIES: IssuePriority[] = ["Lowest", "Low", "Medium", "High", "Highest"];

export const PRIORITY_LABEL: Record<IssuePriority, string> = {
  Lowest: "最低",
  Low: "低",
  Medium: "中",
  High: "高",
  Highest: "最高"
};

export const CATEGORY_LABEL: Record<ColumnCategory, string> = {
  Draft: "草稿",
  Todo: "待办",
  InProgress: "进行中",
  WaitingReply: "待回复",
  PendingRelease: "待发布",
  Testing: "待测试",
  PendingReview: "待验收",
  Closed: "已关闭"
};

/** AP-163: 列表页状态筛选与状态徽章统一以中文展示（接口值仍沿用后端列名 / 列 ID）。 */
export const STATUS_NAME_LABEL: Record<string, string> = {
  Draft: "草稿",
  Todo: "待办",
  "To Do": "待办",
  "In Progress": "进行中",
  WaitingReply: "待回复",
  "Waiting Reply": "待回复",
  PendingRelease: "待发布",
  "Pending Release": "待发布",
  Testing: "待测试",
  PendingReview: "待验收",
  "Pending Verification": "待验收",
  "Pending Review": "待验收",
  Done: "待验收",
  Closed: "已关闭"
};

/** 后端默认英文状态名转中文；自定义列名保持原样。 */
export function statusNameLabel(name: string, category?: ColumnCategory): string {
  const mapped = STATUS_NAME_LABEL[name.trim()] ?? (category ? CATEGORY_LABEL[category] : undefined);
  return mapped ?? name;
}

export const SPRINT_STATE_LABEL: Record<SprintState, string> = {
  Future: "待开始",
  Active: "进行中",
  Completed: "已结束"
};

export const ROLE_LABEL: Record<ProjectRole, string> = {
  Admin: "管理员",
  Member: "成员",
  Viewer: "只读"
};

export const ROLES: ProjectRole[] = ["Admin", "Member", "Viewer"];
