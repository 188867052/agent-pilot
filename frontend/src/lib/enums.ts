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
  Done: "已完成",
  Closed: "已关闭"
};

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
