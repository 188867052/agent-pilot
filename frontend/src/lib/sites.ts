export interface SsoSite {
  clientId: string;
  label: string;
  description: string;
  url: string;
  mark: string;
  current?: boolean;
}

/** 当前站点：站内路由，不参与外链跳转。 */
export const CURRENT_SITE: SsoSite = {
  clientId: "jira",
  label: "Agent Pilot",
  description: "问题与项目管理",
  url: "/",
  mark: "AP",
  current: true
};

/**
 * AP-217：其它系统的入口地址以前写死在这里，线上改端口或换域名都要改前端代码重新发版，
 * 忘记同步就会出现「点进去端口不对 / 404」。现在统一由 `/api/auth/sso/sites`
 * 从统一身份认证取，各系统地址只在 SSO 一处登记。
 *
 * 唯一保留在本地的条目是 Workspace：它跑在用户自己的电脑上，SSO 站点清单登记在云上，
 * 拿不到「访问者这台机器」的地址。在它作为一个客户端登记进 SSO 之前，只能由本站补齐，
 * 并且只在 SSO 清单里确实没有它时才追加（见 mergeLocalSites）。
 */
const LOCAL_ONLY_SITES: SsoSite[] = [
  {
    clientId: "workspace",
    label: "Workspace",
    description: "定时任务管理（本机服务）",
    url: "http://localhost:8000",
    mark: "WS"
  }
];

interface SitesResponse {
  ssoEnabled?: boolean;
  sites?: Array<{
    clientId?: string;
    label?: string;
    description?: string;
    url?: string;
    mark?: string;
  }>;
}

/** 进程内缓存：切换器每次展开都请求没有意义，成功结果复用一次会话。 */
let cachedSites: SsoSite[] | null = null;
let pendingRequest: Promise<SsoSite[]> | null = null;

export function cachedSsoSites(): SsoSite[] | null {
  return cachedSites;
}

/** 仅供测试重置缓存。 */
export function resetSsoSitesCache(): void {
  cachedSites = null;
  pendingRequest = null;
}

function normalize(raw: NonNullable<SitesResponse["sites"]>[number]): SsoSite | null {
  if (!raw?.clientId || !raw?.url) return null;
  if (raw.clientId === CURRENT_SITE.clientId) return null;
  return {
    clientId: raw.clientId,
    label: raw.label || raw.clientId,
    description: raw.description || "",
    url: raw.url,
    mark: raw.mark ? raw.mark.toUpperCase() : raw.clientId.slice(0, 2).toUpperCase()
  };
}

/** SSO 清单里缺哪些本机条目，就把哪些补上；SSO 已登记的以 SSO 为准。 */
export function mergeLocalSites(list: SsoSite[]): SsoSite[] {
  const missing = LOCAL_ONLY_SITES.filter(
    (local) => !list.some((site) => site.clientId === local.clientId)
  );
  return [...list, ...missing];
}

async function requestSites(): Promise<SsoSite[]> {
  const response = await fetch("/api/auth/sso/sites", { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as SitesResponse;
  const list = (data.sites ?? [])
    .map(normalize)
    .filter((site): site is SsoSite => site !== null);
  return mergeLocalSites(list);
}

/**
 * 拉取站点清单。失败时返回本机兜底条目且不写缓存，下次展开会重试：
 * Workspace 跑在用户自己电脑上，与 SSO 是否可达无关，不该被一起弄丢；
 * 而远端系统地址一律不兜底，避免留下端口已过期的错误链接。
 */
export function loadSsoSites(): Promise<SsoSite[]> {
  if (cachedSites) return Promise.resolve(cachedSites);
  pendingRequest ??= requestSites()
    .then((list) => {
      cachedSites = list;
      return list;
    })
    .catch(() => mergeLocalSites([]))
    .finally(() => {
      pendingRequest = null;
    });
  return pendingRequest;
}

/** 测试用：只测合并规则，不关心网络。 */
export const __localSites = LOCAL_ONLY_SITES;
