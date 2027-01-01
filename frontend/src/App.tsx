import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { apiRequest, authStorage } from "./api";
import { AuthContext } from "./app-context";
import RequireAuth from "./components/require-auth";
import { isProjectPagePath } from "./lib/project-routes";
import { buildLogoutReturnUrl, redirectToSso } from "./lib/sso";
import { loadSystemVariables } from "./lib/system-variables";
import { useTabActivationRefresh } from "./lib/tab-activation-refresh";
import type { UserDto } from "./lib/types";
import SsoLogoutPage from "./pages/SsoLogoutPage";

// 页面按路由懒加载：登录页 / 看板等非首屏代码不进入入口包。
const SsoCallbackPage = lazy(() => import("./pages/SsoCallbackPage"));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage"));
const ProjectLayout = lazy(() => import("./app-layout"));
const ProjectReadmePage = lazy(() => import("./pages/ProjectReadmePage"));
const BoardPage = lazy(() => import("./pages/BoardPage"));
const ListPage = lazy(() => import("./pages/ListPage"));
const BacklogPage = lazy(() => import("./pages/BacklogPage"));
const IssuePage = lazy(() => import("./pages/IssuePage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const AllIssuesPage = lazy(() => import("./pages/AllIssuesPage"));
const GlobalBoardPage = lazy(() => import("./pages/GlobalBoardPage"));
const GlobalBacklogPage = lazy(() => import("./pages/GlobalBacklogPage"));
const GlobalDashboardPage = lazy(() => import("./pages/GlobalDashboardPage"));
const GlobalSettingsPage = lazy(() => import("./pages/GlobalSettingsPage"));
const AccountPage = lazy(() => import("./pages/AccountPage"));

function NotFoundPage() {
  return (
    <main className="page-shell not-found">
      <p className="eyebrow">404 · 页面不存在</p>
      <h1>这条路径没有数据。</h1>
      <Link className="button primary" to="/">
        返回项目列表
      </Link>
    </main>
  );
}

/** AP-216: 旧链接 /p/issues/AP-207 重定向到 /issues/AP-207；旧项目页 /p/AP/board 重定向到 /AP/board。 */
function LegacyProjectPathRedirect() {
  const params = useParams();
  const location = useLocation();
  const projectKey = params.projectKey ?? "";
  const rest = params["*"] ?? "";
  const target = projectKey === "issues" ? `/issues/${rest}` : `/${projectKey}/${rest || "board"}`;
  return <Navigate to={`${target}${location.search}${location.hash}`} replace />;
}

/** AP-71: 兼容历史 /login 链接，直接跳转统一身份认证。 */
function SsoLoginRedirect() {
  const location = useLocation();
  useEffect(() => {
    const next = new URLSearchParams(location.search).get("next") || "/";
    void redirectToSso(next);
  }, [location.search]);
  return <div className="page-shell route-loading">正在跳转统一身份认证…</div>;
}

export default function App() {
  useTabActivationRefresh();
  const location = useLocation();
  const [auth, setAuth] = useState(() => ({
    isAuthenticated: Boolean(authStorage.token()),
    accountEmail: authStorage.email() ?? "",
    user: null as UserDto | null,
  }));
  const signingOutRef = useRef(false);
  const [signingOut, setSigningOut] = useState(false);

  const signIn = (token: string, email: string) => {
    authStorage.save(token, email);
    setAuth({ isAuthenticated: true, accountEmail: email, user: null });
  };

  const clearLocalSession = () => {
    authStorage.clear();
    setAuth({ isAuthenticated: false, accountEmail: "", user: null });
  };

  // 退出要走 SSO：撤销全局会话并通知所有接入系统，不能只清本站 token。
  // 关键顺序：先拿到 SSO /logout 地址，再清本地态并跳转；否则 RequireAuth 会抢先跳到
  // SSO /login?clientId=... 中止 /logout 导航，导致 SSO 会话未撤销、再次进入仍显示「检测到已登录」。
  const signOut = async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    // 记住退出前所在的项目页面，重新登录后直接回这里，不经过项目选择页。
    const from = `${location.pathname}${location.search}${location.hash}`;
    try {
      if (isProjectPagePath(location.pathname)) sessionStorage.setItem("jl:login-next", from);
    } catch {
      // 隐私模式下忽略。
    }
    try {
      const config = await apiRequest<{ enabled: boolean; loginUrl?: string; logoutUrl?: string }>("/auth/sso/config");
      if (!config.enabled || !config.logoutUrl) {
        clearLocalSession();
        void redirectToSso(from);
        return;
      }
      // 直接回到 SSO 登录页（带原项目 next），跳过本站 /login，登录后直达原项目。
      const state = Math.random().toString(36).slice(2);
      const returnUrl = buildLogoutReturnUrl(config.loginUrl ?? "", state, from);
      clearLocalSession();
      window.location.assign(`${config.logoutUrl}?returnUrl=${encodeURIComponent(returnUrl)}`);
    } catch {
      clearLocalSession();
      void redirectToSso(from);
    }
  };

  useEffect(() => {
    const onUnauthorized = () => {
      if (!signingOutRef.current) clearLocalSession();
    };
    window.addEventListener("jl:unauthorized", onUnauthorized);
    // SSO 退出页在 iframe 里清了本站 localStorage，其他已打开的标签页要同步退出。
    const onStorage = (event: StorageEvent) => {
      if (event.key === "jl_token" && !event.newValue && authStorage.token()) clearLocalSession();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("jl:unauthorized", onUnauthorized);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // AP-176：登录后拉取后端系统变量表（刷新间隔 / 最近访问条数等），供全局设置与各页面读取。
  useEffect(() => {
    if (auth.isAuthenticated) void loadSystemVariables();
  }, [auth.isAuthenticated]);

  useEffect(() => {
    if (!auth.isAuthenticated) return undefined;
    let active = true;
    apiRequest<UserDto>("/auth/me")
      .then((profile) => {
        if (active) setAuth((current) => ({ ...current, accountEmail: profile.email, user: profile }));
      })
      .catch((error) => {
        if (active && error.status === 401) clearLocalSession();
      });
    return () => {
      active = false;
    };
  }, [auth.isAuthenticated]);

  return (
    <AuthContext.Provider
      value={{
        ...auth,
        signingOut,
        signIn,
        signOut,
        updateUser: (user) => setAuth((current) => ({ ...current, user, accountEmail: user.email })),
      }}
    >
      <Suspense fallback={<div className="page-shell route-loading">页面加载中…</div>}>
        <Routes>
          <Route path="/login" element={<SsoLoginRedirect />} />
          <Route path="/sso/callback" element={<SsoCallbackPage />} />
          <Route path="/sso/logout" element={<SsoLogoutPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/issues" element={<AllIssuesPage />} />
            <Route path="/backlog" element={<GlobalBacklogPage />} />
            {/* AP-216: 问题详情短链 /issues/AP-207，与 /issues 列表路由共存。 */}
            <Route path="/issues/:issueKey" element={<IssuePage />} />
            <Route path="/dashboard" element={<GlobalDashboardPage />} />
            <Route path="/board" element={<GlobalBoardPage />} />
            <Route path="/settings" element={<GlobalSettingsPage />} />
            <Route path="/account" element={<AccountPage />} />
            {/* AP-128: 设置页统一到 /settings，旧 /settings/navigation 兼容重定向 */}
            <Route path="/settings/navigation" element={<Navigate to="/settings" replace />} />
            {/* AP-216: 旧链接（/p/issues/AP-207、/p/AP/board）兼容重定向到不带 /p/ 的新地址。 */}
            <Route path="/p/:projectKey/*" element={<LegacyProjectPathRedirect />} />
            <Route path="/:projectKey" element={<ProjectLayout />}>
              <Route index element={<Navigate to="board" replace />} />
              <Route path="board" element={<BoardPage />} />
              <Route path="list" element={<ListPage />} />
              <Route path="backlog" element={<BacklogPage />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="members" element={<Navigate to="../settings#members" replace />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="readme" element={<ProjectReadmePage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </AuthContext.Provider>
  );
}
