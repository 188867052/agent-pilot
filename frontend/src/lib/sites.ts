/** 本机服务地址（仅当用户浏览器所在机器可访问时才展示入口）。 */
const LOCAL_SITE_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i;

export function isLocalSiteUrl(url: string): boolean {
  return LOCAL_SITE_PATTERN.test(url);
}

/** AP-76: 轻量探测本机服务是否在线，超时或连接拒绝视为不可达。 */
export async function isSiteReachable(url: string, timeoutMs = 1000): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: "GET", mode: "no-cors", signal: controller.signal });
    return response.ok || response.type === "opaque";
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface SsoSite {
  label: string;
  description: string;
  url: string;
  mark: string;
  current?: boolean;
}

/** 共用同一套 SSO 登录的站点。Agent Pilot 为当前站点，使用站内路由。 */
export const SSO_SITES: SsoSite[] = [
  {
    label: "Agent Pilot",
    description: "问题与项目管理",
    url: "/",
    mark: "AP",
    current: true
  },
  {
    label: "QuantFold",
    description: "量化数据工作台",
    url: "http://122.51.32.81:8080",
    mark: "QF"
  },
  {
    label: "对账项目",
    description: "收支对账与账目管理",
    url: "http://122.51.32.81:8081",
    mark: "LG"
  },
  {
    label: "Workspace",
    description: "定时任务管理（本机服务）",
    url: "http://localhost:8000",
    mark: "WS"
  },
  {
    label: "统一身份认证",
    description: "SSO 登录与管理",
    url: "http://122.51.32.81:8083",
    mark: "SSO"
  }
];
