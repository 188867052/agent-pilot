/**
 * JIRA-35: 筛选栏下拉互斥注册表。
 * 所有基于 <details> 的下拉（多选、单选排序、状态操作）共用，打开一个会收起其他已展开的下拉。
 * AP-106: 鼠标离开下拉区域、或点击/按下其他位置时统一收起所有展开的下拉。
 */
let openDetails: HTMLDetailsElement | null = null;
let listenersInstalled = false;
let closeTimer: number | null = null;
const observed = new WeakSet<HTMLDetailsElement>();

/** AP-106: 鼠标移出下拉后的延迟收起时间，留出从 summary 移动到菜单的缓冲。 */
export const DROPDOWN_LEAVE_DELAY_MS = 180;

function cancelScheduledClose(): void {
  if (closeTimer !== null) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }
}

function closeOpenDetails(): void {
  cancelScheduledClose();
  if (!openDetails || !openDetails.open) return;
  const target = openDetails;
  openDetails = null;
  target.open = false;
  // 同步通知受控组件（如 IssuePage 的状态操作菜单）与 React onToggle。
  target.dispatchEvent(new Event("toggle"));
}

function installGlobalListeners(): void {
  if (listenersInstalled || typeof document === "undefined") return;
  listenersInstalled = true;
  const dismissIfOutside = (event: Event) => {
    const target = event.target as Node;
    if (openDetails && !openDetails.contains(target)) closeOpenDetails();
    // 兜底：关闭所有已注册但可能与注册表短暂失同步的展开下拉。
    for (const details of document.querySelectorAll<HTMLDetailsElement>("details[open]")) {
      if (!observed.has(details) || details.contains(target)) continue;
      details.open = false;
      if (openDetails === details) openDetails = null;
      cancelScheduledClose();
      details.dispatchEvent(new Event("toggle"));
    }
  };
  document.addEventListener("pointerdown", dismissIfOutside, true);
  document.addEventListener("click", dismissIfOutside, true);
}

function observeElement(details: HTMLDetailsElement): void {
  if (observed.has(details)) return;
  observed.add(details);
  details.addEventListener("mouseenter", cancelScheduledClose);
  details.addEventListener("mouseleave", () => {
    if (!details.open) return;
    cancelScheduledClose();
    closeTimer = window.setTimeout(() => {
      closeTimer = null;
      closeOpenDetails();
    }, DROPDOWN_LEAVE_DELAY_MS);
  });
}

export function registerDropdownToggle(details: HTMLDetailsElement | null): void {
  if (!details) return;
  installGlobalListeners();
  observeElement(details);
  if (details.open) {
    if (openDetails && openDetails !== details) {
      const previous = openDetails;
      openDetails = null;
      previous.open = false;
    }
    cancelScheduledClose();
    openDetails = details;
  } else if (openDetails === details) {
    cancelScheduledClose();
    openDetails = null;
  }
}
