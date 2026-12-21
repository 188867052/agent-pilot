import { lazy, Suspense, useEffect, useState } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";
import { AuthContext } from "./app-context";
import { apiRequest, authStorage } from "./api";
import type { UserDto } from "./lib/types";
import RequireAuth from "./components/require-auth";

// 页面按路由懒加载：登录页 / 看板等非首屏代码不进入入口包。
const LoginPage = lazy(() => import("./pages/LoginPage"));
const SsoCallbackPage = lazy(() => import("./pages/SsoCallbackPage"));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage"));
const ProjectLayout = lazy(() => import("./app-layout"));
const BoardPage = lazy(() => import("./pages/BoardPage"));
const ListPage = lazy(() => import("./pages/ListPage"));
const BacklogPage = lazy(() => import("./pages/BacklogPage"));
const IssuePage = lazy(() => import("./pages/IssuePage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const MembersPage = lazy(() => import("./pages/MembersPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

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

export default function App() {
  const [auth, setAuth] = useState(() => ({
    isAuthenticated: Boolean(authStorage.token()),
    accountEmail: authStorage.email() ?? "",
    user: null as UserDto | null
  }));

  const signIn = (token: string, email: string) => {
    authStorage.save(token, email);
    setAuth({ isAuthenticated: true, accountEmail: email, user: null });
  };

  const signOut = () => {
    authStorage.clear();
    setAuth({ isAuthenticated: false, accountEmail: "", user: null });
  };

  useEffect(() => {
    const onUnauthorized = () => signOut();
    window.addEventListener("jl:unauthorized", onUnauthorized);
    return () => window.removeEventListener("jl:unauthorized", onUnauthorized);
  }, []);

  useEffect(() => {
    if (!auth.isAuthenticated) return undefined;
    let active = true;
    apiRequest<UserDto>("/auth/me")
      .then((profile) => {
        if (active) setAuth((current) => ({ ...current, accountEmail: profile.email, user: profile }));
      })
      .catch((error) => {
        if (active && error.status === 401) signOut();
      });
    return () => {
      active = false;
    };
  }, [auth.isAuthenticated]);

  return (
    <AuthContext.Provider value={{ ...auth, signIn, signOut }}>
      <Suspense fallback={<div className="page-shell route-loading">页面加载中…</div>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso/callback" element={<SsoCallbackPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/p/:projectKey" element={<ProjectLayout />}>
              <Route index element={<Navigate to="board" replace />} />
              <Route path="board" element={<BoardPage />} />
              <Route path="list" element={<ListPage />} />
              <Route path="backlog" element={<BacklogPage />} />
              <Route path="issues/:issueId" element={<IssuePage />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="members" element={<MembersPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </AuthContext.Provider>
  );
}
