/** 列表分页的纯工具函数：页码从 1 开始，pageSize 非法时回退到默认值。 */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
/** AP-112 返工：issue 详情页评论与变更历史分页默认每页 10 条。 */
export const DEFAULT_ACTIVITY_PAGE_SIZE = 10;

export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  /** 当前页第一条的序号（1 开始），无数据时为 0。 */
  start: number;
  /** 当前页最后一条的序号（1 开始），无数据时为 0。 */
  end: number;
}

export function normalizePageSize(value: string | null | undefined): number {
  const parsed = Number(value);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(parsed) ? parsed : DEFAULT_PAGE_SIZE;
}

export function normalizePage(value: string | null | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

/** 裁剪页码到有效区间；当总数变化导致越界时避免显示空白页。 */
export function clampPage(page: number, totalPages: number): number {
  if (totalPages <= 1) return 1;
  return Math.min(Math.max(1, Math.floor(page)), totalPages);
}

export function paginate<T>(items: T[], page: number, pageSize: number): PagedResult<T> {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = clampPage(page, totalPages);
  const startIndex = (current - 1) * pageSize;
  const pageItems = items.slice(startIndex, startIndex + pageSize);
  return {
    items: pageItems,
    page: current,
    pageSize,
    total,
    totalPages,
    start: total === 0 ? 0 : startIndex + 1,
    end: startIndex + pageItems.length
  };
}

/** 生成分页控件的页码序列，超过 window 时用 null 表示省略号。 */
export function pageNumbers(current: number, totalPages: number, window = 2): Array<number | null> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = new Set<number>([1, totalPages]);
  for (let p = current - window; p <= current + window; p += 1) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const result: Array<number | null> = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) result.push(null);
    result.push(page);
  });
  return result;
}
