import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../app-context";
import { redirectToSso } from "../lib/sso";
import { isProjectPagePath } from "../lib/project-routes";

/**
 * 受保护路由的登录守卫：未登录时直接跳转 SSO 登录（不再展示站内登录页），
 * 登录成功后由 SSO 回调按 next 参数回跳原地址。
 */
export default function RequireAuth() {
  const { isAuthenticated, signingOut } = useAuth();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    if (isAuthenticated || signingOut) return;
    const next = `${location.pathname}${location.search}${location.hash}`;
    try {
      if (isProjectPagePath(location.pathname)) sessionStorage.setItem("jl:login-next", next);
    } catch {
      // sessionStorage 不可用时维持原有 next 行为。
    }
    setRedirecting(true);
    void redirectToSso(next);
  }, [isAuthenticated, signingOut, location.pathname, location.search, location.hash]);

  if (!isAuthenticated) {
    return <div className="page-shell route-loading">
      {signingOut ? "正在退出所有系统…" : (redirecting ? "正在跳转统一身份认证…" : "正在检查登录状态…")}
    </div>;
  }

  return <Outlet />;
}
