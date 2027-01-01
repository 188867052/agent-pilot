import { useSyncExternalStore } from "react";
import { persistUiSetting } from "./ui-settings";

export const PROJECT_NAV_ITEMS = [
  { to: "board", label: "看板", key: "project:board", icon: "board" },
  { to: "list", label: "列表", key: "project:list", icon: "list" },
  { to: "backlog", label: "Backlog", key: "project:backlog", icon: "backlog" },
  { to: "dashboard", label: "仪表盘", key: "project:dashboard", icon: "dashboard" },
] as const;

/** AP-293：顶栏「设置」入口（齿轮图标），位于仪表盘右侧，由全局导航链接里的「设置」开关控制显隐。 */
export const SETTINGS_NAV_ITEM = { to: "/settings", label: "设置", key: "global:settings", icon: "settings" } as const;

/** AP-117: 用户可配置顶部导航链接的显示与隐藏。设置入口始终保留，避免无法返回导航设置。 */
export const NAV_LINK_GROUPS = [
  {
    title: "全局导航链接",
    items: [
      { key: "global:issues", label: "列表" },
      { key: "global:backlog", label: "Backlog" },
      { key: "global:dashboard", label: "仪表盘" },
      // AP-293: 顶栏「设置」齿轮入口，位于仪表盘右侧，可在此控制显示/隐藏。
      { key: "global:settings", label: "设置" },
      { key: "global:stats", label: "顶部状态统计" },
      // AP-237: 控制顶部左上角「其他站点快捷链接」下拉是否展示。
      { key: "global:sites", label: "其他站点快捷链接" },
    ],
  },
  {
    title: "项目导航链接",
    items: [
      { key: "project:board", label: "看板" },
      { key: "project:list", label: "列表" },
      { key: "project:backlog", label: "Backlog" },
      { key: "project:dashboard", label: "仪表盘" },
    ],
  },
] as const;

export type NavVisibility = Record<string, boolean>;

const STORAGE_KEY = "jl:nav-visibility";
const CHANGE_EVENT = "jl:nav-visibility-change";

export const DEFAULT_NAV_VISIBILITY: NavVisibility = Object.fromEntries(
  NAV_LINK_GROUPS.flatMap((group) => group.items.map((item) => [item.key, true])),
);

let snapshot: NavVisibility = { ...DEFAULT_NAV_VISIBILITY };

function readStorage(): NavVisibility {
  if (typeof window === "undefined") return { ...DEFAULT_NAV_VISIBILITY };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NAV_VISIBILITY };
    const parsed = JSON.parse(raw) as NavVisibility;
    const result: NavVisibility = { ...DEFAULT_NAV_VISIBILITY };
    for (const key of Object.keys(DEFAULT_NAV_VISIBILITY)) {
      if (typeof parsed[key] === "boolean") result[key] = parsed[key];
    }
    return result;
  } catch {
    return { ...DEFAULT_NAV_VISIBILITY };
  }
}

snapshot = readStorage();

export function saveNavVisibility(next: NavVisibility): NavVisibility {
  const cleaned: NavVisibility = { ...DEFAULT_NAV_VISIBILITY };
  for (const key of Object.keys(DEFAULT_NAV_VISIBILITY)) {
    cleaned[key] = next[key] !== false;
  }
  snapshot = cleaned;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      /* 忽略存储不可用 */
    }
    // AP-253：导航显示/隐藏是站点级配置，同步落库（localStorage 仅作首屏缓存）。
    persistUiSetting("nav-visibility", cleaned);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
  return cleaned;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = () => {
    snapshot = readStorage();
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function useNavVisibility(): NavVisibility {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => DEFAULT_NAV_VISIBILITY,
  );
}

export function isNavVisible(visibility: NavVisibility, key: string): boolean {
  // AP-275：成员管理已移入项目设置，不再作为项目导航链接展示。
  if (key === "project:members") return false;
  return visibility[key] !== false;
}
