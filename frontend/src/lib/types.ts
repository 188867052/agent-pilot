export type IssueType = "Task" | "Bug" | "Story" | "Epic" | "SubTask";
export type IssuePriority = "Lowest" | "Low" | "Medium" | "High" | "Highest";
export type ColumnCategory =
  "Draft" | "Todo" | "InProgress" | "WaitingReply" | "PendingRelease" | "Testing" | "PendingReview" | "Closed";
export type SprintState = "Future" | "Active" | "Completed";
export type ProjectRole = "Viewer" | "Member" | "Admin";

export interface UserDto {
  id: number;
  email: string;
  displayName: string;
  avatarColor: string;
  /** AP-374：是否为平台管理员（可执行 purge-offline、修改全局 UI 配置等全局写操作，由后端 /auth/me 返回）。 */
  isPlatformAdmin?: boolean;
}

export interface ProjectSummary {
  id: number;
  key: string;
  name: string;
  description: string | null;
  lead: UserDto | null;
  issueCount: number;
  openIssueCount: number;
  todoCount: number;
  inProgressCount: number;
  waitingReplyCount?: number;
  pendingReleaseCount: number;
  /** AP-363：正式环境测试中（待测试）的工单数。 */
  testingCount?: number;
  doneCount: number;
  closeCount: number;
  memberCount: number;
  myRole: ProjectRole;
  autoMergeAndDeploy?: boolean;
  /** AP-264：项目默认 release 环境（NULL/空表示未设置）。 */
  defaultReleaseEnvironment?: string | null;
  /** AP-345：项目文档链接。 */
  documentationUrl?: string | null;
  requirementDocument?: string | null;
  sortOrder?: number;
}

export interface ColumnDto {
  id: number;
  name: string;
  category: ColumnCategory;
  sortOrder: number;
  wipLimit: number | null;
}

export interface MemberDto {
  user: UserDto;
  role: ProjectRole;
  joinedAtUtc: string;
}

export interface ProjectDetail {
  id: number;
  key: string;
  name: string;
  description: string | null;
  lead: UserDto | null;
  myRole: ProjectRole;
  columns: ColumnDto[];
  members: MemberDto[];
  autoMergeAndDeploy?: boolean;
  /** AP-264：项目默认 release 环境（NULL/空表示未设置）。 */
  defaultReleaseEnvironment?: string | null;
  /** AP-345：项目文档链接。 */
  documentationUrl?: string | null;
  requirementDocument?: string | null;
}

export interface IssueSummary {
  id: number;
  key: string;
  title: string;
  type: IssueType;
  priority: IssuePriority;
  columnId: number;
  columnName: string;
  columnCategory: ColumnCategory;
  sprintId: number | null;
  assignee: UserDto | null;
  storyPoints: number | null;
  commentCount: number;
  attachmentCount: number;
  updatedAtUtc: string;
  dueDate: string | null;
  rank: number;
  autoExecute: boolean;
  isHotfix?: boolean;
  createdAtUtc: string;
}

export interface AgentCommentReadDto {
  agentName: string;
  readAtUtc: string;
}

export interface CommentDto {
  id: number;
  body: string;
  author: UserDto;
  createdAtUtc: string;
  updatedAtUtc: string | null;
  isPinned?: boolean;
  pinnedAtUtc?: string | null;
  agentReads?: AgentCommentReadDto[];
}

export interface AttachmentDto {
  id: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploader: UserDto;
  createdAtUtc: string;
}

export interface IssueHistoryDto {
  id: number;
  field: string;
  fieldLabel: string;
  oldValue: string | null;
  newValue: string | null;
  actor: UserDto;
  createdAtUtc: string;
}

/** AP-227：相关工单条目。 */
export interface RelatedIssue {
  id: number;
  key: string;
  title: string;
  projectName: string;
  columnCategory: ColumnCategory;
  columnName: string;
  /** AP-227 返工：该工单在描述 / 评论中引用了当前工单，自动出现在相关列表（只读）。 */
  isReference?: boolean;
  /** AP-321：关联类型（Related / Dependency「依赖」）。 */
  linkType?: string | null;
  /** AP-360：依赖方向（Outgoing=本工单依赖对方，Incoming=对方依赖本工单）。 */
  linkDirection?: string | null;
}

export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface IssueDetail {
  id: number;
  key: string;
  title: string;
  description: string | null;
  type: IssueType;
  priority: IssuePriority;
  projectId: number;
  projectKey: string;
  projectName: string;
  column: ColumnDto;
  sprintId: number | null;
  sprintName: string | null;
  assignee: UserDto | null;
  reporter: UserDto;
  storyPoints: number | null;
  dueDate: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
  completedAtUtc: string | null;
  rank: number;
  autoExecute: boolean;
  isHotfix?: boolean;
  documentationUrl?: string | null;
  requirementDocument?: string | null;
  comments: CommentDto[];
  attachments: AttachmentDto[];
}

export interface SprintDto {
  id: number;
  name: string;
  goal: string | null;
  state: SprintState;
  startDate: string | null;
  endDate: string | null;
  issueCount: number;
  doneCount: number;
  totalPoints: number;
  donePoints: number;
}

export interface BoardColumn {
  column: ColumnDto;
  issues: IssueSummary[];
}

export interface Board {
  columns: BoardColumn[];
  activeSprint: SprintDto | null;
  sprints: SprintDto[];
}

export interface SprintWithIssues {
  sprint: SprintDto;
  issues: IssueSummary[];
}

export interface Backlog {
  sprints: SprintWithIssues[];
  backlogIssues: IssueSummary[];
  completedSprints: SprintDto[];
}

export interface StatusCount {
  columnId: number;
  name: string;
  category: ColumnCategory;
  count: number;
}

export interface SprintProgress {
  id: number;
  name: string;
  total: number;
  done: number;
  totalPoints: number;
  donePoints: number;
  endDate: string | null;
}

export interface Dashboard {
  totalIssues: number;
  openIssues: number;
  doneIssues: number;
  unassignedIssues: number;
  completionRate: number;
  byStatus: StatusCount[];
  byType: { type: IssueType; count: number }[];
  byPriority: { priority: IssuePriority; count: number }[];
  byAssignee: { userId: number | null; name: string; email: string | null; avatarColor: string; count: number }[];
  activeSprint: SprintProgress | null;
  createdLast14Days: { date: string; count: number }[];
}

export interface IssueFilters {
  search?: string;
  type?: IssueType | "";
  priority?: IssuePriority | "";
  columnId?: number | "";
  sprintId?: number | "";
  assigneeId?: number | "";
  /** 多选筛选：逗号分隔值，与上面的单值参数可并存。 */
  types?: string;
  priorities?: string;
  columnIds?: string;
  sprintIds?: string;
  assigneeIds?: string;
  unassigned?: boolean;
  backlog?: boolean;
  /** AP-207 打回：按创建时间（UTC 日，yyyy-MM-dd，含当日）范围筛选，来自仪表盘日期柱状图跳转。 */
  from?: string;
  to?: string;
  /** AP-238：From / To 作用的时间字段，updated 表示按更新时间筛选；缺省按创建时间。 */
  dateType?: "updated";
  /** 旧链接兼容：只看某一天（yyyy-MM-dd）新建的问题。 */
  createdDate?: string;
  sort?: string;
}
