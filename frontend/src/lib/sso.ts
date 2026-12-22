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
