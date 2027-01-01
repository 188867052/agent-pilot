import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** AP-216: 问题详情页短链使用全局唯一的 issue key（如 /issues/AP-207），与 /issues 列表共存。 */
export const issueDetailPath = (issueKey: string) => `/issues/${issueKey}`;

interface IssueLocationState {
  /** 进入详情前的完整路径（含筛选参数），用于返回时恢复视图。 */
  from?: string;
}

/**
 * 打开问题详情页：把当前路径记到 history.state，
 * 详情页返回时即可回到原来的列表筛选 / 看板迭代。
 */
export function useOpenIssue() {
  const navigate = useNavigate();
  const location = useLocation();

  return useCallback(
    (issueKey: string) =>
      navigate(issueDetailPath(issueKey), {
        state: { from: `${location.pathname}${location.search}` } satisfies IssueLocationState,
      }),
    [location.pathname, location.search, navigate],
  );
}
