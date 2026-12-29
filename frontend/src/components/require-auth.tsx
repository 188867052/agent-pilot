import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../app-context";
import { redirectToSso } from "../lib/sso";
import { isProjectPagePath } from "../lib/project-routes";
import { loadUiSettings } from "../lib/ui-settings";
import QuickLinksSidebar from "./quick-links-sidebar";

/**
 * 受保护路由的登录守卫：未登录时直接跳转 SSO 登录（不再展示站内登录页），
 * 登录成功后由 SSO 回调按 next 参数回跳原地址。
 */
export default function RequireAuth() {
  const { isAuthenticated, signingOut } = useAuth();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);
  // AP-253：进入受保护页面前先把数据库里的界面配置写入本地首屏缓存，
  // 避免页面先用默认值挂载、再被「挂载即保存」回写覆盖服务端配置。
  const [settingsReady, setSettingsReady] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setSettingsReady(false);
      return undefined;
    }
    let active = true;
    void loadUiSettings().finally(() => {
      if (active) setSettingsReady(true);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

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

  if (!settingsReady) {
    return <div className="page-shell route-loading">正在加载界面配置…</div>;
  }

  // AP-288：左侧快捷链接区域在所有受保护页面显示。
  return (
    <div className="app-with-quick-links">
      <QuickLinksSidebar />
      <div className="app-with-quick-links-main"><Outlet /></div>
    </div>
  );
}
