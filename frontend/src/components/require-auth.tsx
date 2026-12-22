import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../app-context";

/**
 * 受保护路由的登录守卫：未登录时跳转到登录页，并携带当前地址，
 * 登录成功后由 LoginPage 的 next 参数回跳。
 */
export default function RequireAuth() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    // 记录被拦截的项目地址：即使 SSO 入口把 next 写成默认 "/"，登录后仍回到原项目。
    try {
      if (next.startsWith("/p/")) sessionStorage.setItem("jl:login-next", next);
    } catch {
      // sessionStorage 不可用时维持原有 next 行为。
    }
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return <Outlet />;
}
