/**
 * JIRA-41: 看板每列每页固定显示 5 条（包括 QUANT 看板）。
 * 保留 hook 形式，供各看板列统一读取每页条数。
 */
export const BOARD_PAGE_SIZE = 5;

export function useBoardPageSize(): number {
  return BOARD_PAGE_SIZE;
}
