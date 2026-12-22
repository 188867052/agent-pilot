/**
 * JIRA-35: 筛选栏下拉互斥注册表。
 * 所有基于 <details> 的下拉（多选、单选排序）共用，打开一个会收起其他已展开的下拉。
 */
let openDetails: HTMLDetailsElement | null = null;

export function registerDropdownToggle(details: HTMLDetailsElement | null): void {
  if (!details) return;
  if (details.open) {
    if (openDetails && openDetails !== details) openDetails.open = false;
    openDetails = details;
  } else if (openDetails === details) {
    openDetails = null;
  }
}
