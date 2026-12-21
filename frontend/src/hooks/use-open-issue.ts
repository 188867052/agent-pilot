import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export const issueDetailPath = (projectKey: string, issueId: number) =>
  `/p/${projectKey}/issues/${issueId}`;

interface IssueLocationState {
  /** 进入详情前的完整路径（含筛选参数），用于返回时恢复视图。 */
  from?: string;
}

/**
 * 打开问题详情页：把当前路径记到 history.state，
 * 详情页返回时即可回到原来的列表筛选 / 看板迭代。
 */
export function useOpenIssue(projectKey: string) {
  const navigate = useNavigate();
  const location = useLocation();

  return useCallback(
    (issueId: number) =>
      navigate(issueDetailPath(projectKey, issueId), {
        state: { from: `${location.pathname}${location.search}` } satisfies IssueLocationState
      }),
    [location.pathname, location.search, navigate, projectKey]
  );
}
