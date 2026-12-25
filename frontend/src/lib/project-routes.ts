/**
 * AP-216: 项目页 URL 去掉 /p/ 前缀，统一为 /<projectKey>/<page>（如 /AP/board）。
 * 旧链接 /p/AP/board、/p/issues/AP-207 由 App 路由兼容重定向到新地址。
 */
const PROJECT_PAGE_PATTERN = /^\/[^/]+\/(?:board|list|backlog|dashboard|members|settings|readme)(?:\/|$)/;

/** 判断路径是否为项目页（用于退出登录后记住回跳地址），兼容尚未重定向的旧 /p/ 链接。 */
export function isProjectPagePath(pathname: string): boolean {
  return PROJECT_PAGE_PATTERN.test(pathname) || pathname.startsWith("/p/");
}
