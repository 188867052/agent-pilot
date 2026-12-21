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
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return <Outlet />;
}
