/**
 * 用服务端下发的 SSO 登录地址构造最终跳转链接。
 *
 * /auth/sso/config 返回的地址里已经带了一组 state/next（默认值），
 * 这里必须覆盖而不是追加，否则 SSO 回调会收到重复的 state/next 参数。
 */
export function buildSsoLoginUrl(loginUrl: string, state: string, next: string): string {
  try {
    const url = new URL(loginUrl, window.location.origin);
    url.searchParams.set("state", state);
    url.searchParams.set("next", next);
    return url.toString();
  } catch {
    return loginUrl;
  }
}

/**
 * AP-71: 不再展示站内登录页；未登录或访问 /login 时直接跳转到统一身份认证（SSO）。
 */
export async function redirectToSso(next = "/"): Promise<void> {
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  try {
    const config = (await (await fetch("/api/auth/sso/config")).json()) as {
      enabled?: boolean;
      loginUrl?: string;
    };
    if (config.enabled && config.loginUrl) {
      const state = Math.random().toString(36).slice(2);
      window.location.assign(buildSsoLoginUrl(config.loginUrl, state, safeNext));
      return;
    }
    window.location.assign("/");
  } catch {
    window.location.assign("/");
  }
}

/**
 * 退出后的落点：直接回到 SSO 登录页（站内相对路径，SSO 的登出页接受），
 * 带上 clientId / redirectUri / state 与当前项目 next。
 * 这样登录成功后票据直接带 next 回 Jira 原项目，不经过本站 /login，也不出现项目选择页。
 */
export function buildLogoutReturnUrl(loginUrl: string, state: string, from: string): string {
  const next = from.startsWith("/") && !from.startsWith("//") ? from : "/";
  const full = buildSsoLoginUrl(loginUrl, state, next);
  try {
    const url = new URL(full, window.location.origin);
    return `${url.pathname}${url.search}`;
  } catch {
    return full;
  }
}
