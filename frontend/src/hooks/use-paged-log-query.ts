import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api";

export type SortDirection = "asc" | "desc";

/** 分页元信息（所有分页接口共有；API 响应统计的列表字段名为 endpoints 而非 items）。 */
export interface PagedMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** 后端分页响应约定：items + 分页元信息（Release 日志 / Agent 处理日志 / API 日志 / MCP 调用日志共用）。 */
export interface PagedResult<TItem> extends PagedMeta {
  items: TItem[];
}

export interface PagedLogQueryOptions {
  /** 切换到某列排序时使用的默认方向（时间类列通常为 desc，文本类列为 asc）。 */
  defaultSortDir: (sortBy: string) => SortDirection;
  initialSortBy: string;
  initialSortDir?: SortDirection;
  /** 每页条数可切换时的初始值，默认 20。 */
  initialPageSize?: number;
  /** 每页条数固定（不提供切换控件）时传入，如 MCP 调用日志。 */
  fixedPageSize?: number;
  /** AP-354：用户切换每页条数时回调（调用方用于把分页设置保存到数据库）。 */
  onPageSizeChange?: (value: number) => void;
  /** 其他固定筛选参数（时间范围、方法、结果、mcp 标记等），按传入顺序拼进查询串。 */
  filters?: Record<string, string>;
}

export interface PagedLogQuery<TPage> {
  data: TPage | null;
  loading: boolean;
  error: string;
  search: string;
  setSearch: (value: string) => void;
  page: number;
  setPage: (updater: number | ((current: number) => number)) => void;
  pageSize: number;
  changePageSize: (value: number) => void;
  sortBy: string;
  sortDir: SortDirection;
  toggleSort: (key: string) => void;
  /** 直接按某列排序（列头之外的下拉/按钮切换用），方向取该列默认方向。 */
  changeSortBy: (key: string) => void;
  sortIndicator: (key: string) => string;
  submitSearch: (event: FormEvent) => void;
  /** 重新拉取当前页（保留搜索、排序与页码）。 */
  reload: () => void;
}

/**
 * AP-277：日志类设置页（Release 日志、Agent 处理日志、API 日志、API 响应统计、MCP 调用日志）共用的
 * 「搜索 + 表头排序 + 分页 + 刷新」查询逻辑，统一处理请求取消、加载/错误状态与页码请求串拼装。
 * 请求参数顺序固定为：filters → search → sortBy → sortDir → page → pageSize。
 */
export function usePagedLogQuery<TPage extends PagedMeta>(
  endpoint: string,
  options: PagedLogQueryOptions,
): PagedLogQuery<TPage> {
  const {
    defaultSortDir,
    initialSortBy,
    initialSortDir = "desc",
    initialPageSize = 20,
    fixedPageSize,
    onPageSizeChange,
    filters,
  } = options;

  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSizeState, setPageSizeState] = useState(initialPageSize);
  // AP-354：已保存的每页条数异步加载（或外部修改）后同步到当前查询。
  useEffect(() => {
    setPageSizeState(initialPageSize);
  }, [initialPageSize]);
  const [sortBy, setSortBy] = useState(initialSortBy);
  const [sortDir, setSortDir] = useState<SortDirection>(initialSortDir);
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<TPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pageSize = fixedPageSize ?? pageSizeState;
  const filtersKey = JSON.stringify(filters ?? {});

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(filters ?? {});
    query.set("search", appliedSearch);
    query.set("sortBy", sortBy);
    query.set("sortDir", sortDir);
    query.set("page", String(page));
    query.set("pageSize", String(pageSize));
    setLoading(true);
    setError("");
    apiRequest<TPage>(`${endpoint}?${query}`, { signal: controller.signal })
      .then((result) => setData(result))
      .catch((requestError: Error) => {
        if (requestError.name !== "AbortError") setError(requestError.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // filtersKey 是 filters 的稳定序列化，避免调用方每次渲染新建对象导致重复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, filtersKey, appliedSearch, page, pageSize, sortBy, sortDir, reloadTick]);

  const toggleSort = (key: string) => {
    if (sortBy === key) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      setSortDir(defaultSortDir(key));
    }
    setPage(1);
  };

  const changeSortBy = (key: string) => {
    setSortBy(key);
    setSortDir(defaultSortDir(key));
    setPage(1);
  };

  const sortIndicator = (key: string): string => (sortBy !== key ? "↕" : sortDir === "asc" ? "↑" : "↓");

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setAppliedSearch(search.trim());
    setPage(1);
  };

  const changePageSize = (value: number) => {
    setPageSizeState(value);
    setPage(1);
    onPageSizeChange?.(value);
  };

  // AP-279：保持 reload 引用稳定，便于调用方把它放进轮询 / 事件订阅的依赖数组。
  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  return {
    data,
    loading,
    error,
    search,
    setSearch,
    page,
    setPage,
    pageSize,
    changePageSize,
    sortBy,
    sortDir,
    toggleSort,
    changeSortBy,
    sortIndicator,
    submitSearch,
    reload,
  };
}
