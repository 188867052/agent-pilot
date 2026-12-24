import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, toQuery } from "../api";
import { useDebouncedValue } from "./use-debounced-value";
import { useStatsRefreshMs } from "../lib/stats-refresh";
import { useActiveTab } from "../lib/active-tab";
import type {
  Backlog,
  Board,
  Dashboard,
  IssueDetail,
  IssueFilters,
  IssueHistoryDto,
  IssueSummary,
  MemberDto,
  PagedResult,
  ProjectDetail,
  ProjectSummary,
  SprintDto,
  UserDto
} from "../lib/types";

/** 查询 key 统一挂在 ["project", key] 下，一次 invalidate 就能刷新整个项目的数据。 */
export const projectQueryKey = (projectKey: string) => ["project", projectKey] as const;

export function useProjects() {
  // AP-132: 顶部状态统计自动刷新间隔可配置，默认 3 秒（原 AP-110 固定 1 秒）
  // AP-155: 仅在 Tab 可见且窗口处于焦点时轮询，后台/非当前 Tab 不发起刷新请求。
  const refreshMs = useStatsRefreshMs();
  const active = useActiveTab();
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => apiRequest<ProjectSummary[]>("/projects"),
    refetchInterval: active ? refreshMs : false,
    refetchIntervalInBackground: false
  });
}

export function useProject(projectKey: string) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "detail"],
    queryFn: () => apiRequest<ProjectDetail>(`/projects/${projectKey}`),
    enabled: Boolean(projectKey)
  });
}

export function useProjectMembers(projectKey: string) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "members"],
    queryFn: () => apiRequest<MemberDto[]>(`/projects/${projectKey}/members`),
    enabled: Boolean(projectKey)
  });
}

export function useBoard(projectKey: string, sprintId?: number | null) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "board", sprintId ?? "all"],
    queryFn: () => apiRequest<Board>(`/projects/${projectKey}/board${toQuery({ sprintId })}`),
    enabled: Boolean(projectKey)
  });
}

export function useIssues(projectKey: string, filters: IssueFilters) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "issues", filters],
    queryFn: () => apiRequest<IssueSummary[]>(`/projects/${projectKey}/issues${toQuery({ ...filters })}`),
    enabled: Boolean(projectKey)
  });
}

/** AP-97 / AP-99: 后端全文搜索（标题 / 描述 / 评论），防抖并支持取消过期请求。 */
export function useIssueSearch(projectKey: string, search: string) {
  const term = useDebouncedValue(search.trim(), 180);
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "issue-search", term],
    queryFn: ({ signal }) =>
      apiRequest<IssueSummary[]>(`/projects/${projectKey}/issues?search=${encodeURIComponent(term)}`, { signal }),
    enabled: Boolean(projectKey) && Boolean(term)
  });
}

export function useBacklog(projectKey: string) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "backlog"],
    queryFn: () => apiRequest<Backlog>(`/projects/${projectKey}/backlog`),
    enabled: Boolean(projectKey)
  });
}

export function useSprints(projectKey: string) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "sprints"],
    queryFn: () => apiRequest<SprintDto[]>(`/projects/${projectKey}/sprints`),
    enabled: Boolean(projectKey)
  });
}

export function useDashboard(projectKey: string) {
  return useQuery({
    queryKey: [...projectQueryKey(projectKey), "dashboard"],
    queryFn: () => apiRequest<Dashboard>(`/projects/${projectKey}/dashboard`),
    enabled: Boolean(projectKey)
  });
}

export function useIssue(issueId: number | null) {
  return useQuery({
    queryKey: ["issue", issueId],
    queryFn: () => apiRequest<IssueDetail>(`/issues/${issueId}`),
    enabled: issueId != null
  });
}

/** 按 issue key（如 WORKSPACE-38）查询，供扁平化详情页 URL 使用。 */
export function useIssueByKey(issueKey: string | null) {
  return useQuery({
    queryKey: ["issue", "key", issueKey],
    queryFn: () => apiRequest<IssueDetail>(`/issues/key/${encodeURIComponent(issueKey!)}`),
    enabled: Boolean(issueKey)
  });
}

/** 分页查询 issue 的字段变更历史；只在「变更历史」页签激活时启用。 */
export function useIssueHistory(issueId: number | null, page: number, pageSize: number, enabled: boolean) {
  return useQuery({
    queryKey: ["issue", issueId, "history", page, pageSize],
    queryFn: () =>
      apiRequest<PagedResult<IssueHistoryDto>>(
        `/issues/${issueId}/history?page=${page}&pageSize=${pageSize}`
      ),
    enabled: enabled && issueId != null
  });
}

export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: () => apiRequest<UserDto[]>("/users")
  });
}

/** 数据变更后刷新项目内所有查询与项目列表（卡片上的问题数会变）。 */
export function useRefreshProject(projectKey: string) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: projectQueryKey(projectKey) });
    queryClient.invalidateQueries({ queryKey: ["projects"] });
  };
}
