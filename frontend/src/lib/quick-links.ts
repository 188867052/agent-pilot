import { useEffect, useState } from "react";
import { persistUiSetting } from "./ui-settings";

/** AP-288：左侧区域可配置的快捷链接，站点级共享并支持调整顺序。 */
export interface QuickLink {
  id: string;
  label: string;
  url: string;
}

export const DEFAULT_QUICK_LINKS: QuickLink[] = [
  { id: "projects", label: "项目", url: "/" },
  { id: "board", label: "看板", url: "/board" },
  { id: "issues", label: "列表", url: "/issues" },
  { id: "dashboard", label: "仪表盘", url: "/dashboard" },
  { id: "settings", label: "设置", url: "/settings" }
];

const STORAGE_KEY = "jl:quick-links";
const CHANGE_EVENT = "jl:quick-links-change";
const MAX_LINKS = 20;

/** 只放行站内相对路径与 http(s) 外链，避免 javascript: 等危险协议。 */
export function normalizeQuickLinkUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return "";
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (/^https?:\/\//i.test(url)) return url;
  return "";
}

export function normalizeQuickLinks(raw: unknown): QuickLink[] {
  if (!Array.isArray(raw)) return DEFAULT_QUICK_LINKS.map((item) => ({ ...item }));
  const seen = new Set<string>();
  const result: QuickLink[] = [];
  for (const item of raw.slice(0, MAX_LINKS)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const label = typeof record.label === "string" ? record.label.trim().slice(0, 40) : "";
    const url = typeof record.url === "string" ? normalizeQuickLinkUrl(record.url).slice(0, 500) : "";
    if (!label || !url) continue;
    let id = typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 40) : `${result.length + 1}`;
    while (seen.has(id)) id = `${id}-${result.length + 1}`;
    seen.add(id);
    result.push({ id, label, url });
  }
  return result;
}

export function getQuickLinks(): QuickLink[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_QUICK_LINKS.map((item) => ({ ...item }));
    return normalizeQuickLinks(JSON.parse(raw));
  } catch {
    return DEFAULT_QUICK_LINKS.map((item) => ({ ...item }));
  }
}

export function saveQuickLinks(links: QuickLink[]): QuickLink[] {
  const next = normalizeQuickLinks(links);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式忽略本地缓存失败，服务端仍会保存。
  }
  persistUiSetting("quick-links", next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  return next;
}

export function useQuickLinks(): QuickLink[] {
  const [links, setLinks] = useState<QuickLink[]>(getQuickLinks);
  useEffect(() => {
    const onChange = (event?: Event) => {
      const detail = (event as CustomEvent<QuickLink[]> | undefined)?.detail;
      setLinks(Array.isArray(detail) ? normalizeQuickLinks(detail) : getQuickLinks());
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    const onSettingsLoaded = () => onChange();
    window.addEventListener("jl:ui-settings-loaded", onSettingsLoaded);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
      window.removeEventListener("jl:ui-settings-loaded", onSettingsLoaded);
    };
  }, []);
  return links;
}

/** 判断是否为需要新窗口打开的外部链接。 */
export function isExternalQuickLink(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
