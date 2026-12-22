import { useEffect, useRef } from "react";
import { authStorage } from "../api";

/** 被 SSO 退出页嵌在 iframe 中调用：只清本站登录态，不跳转顶层页面。 */
export default function SsoLogoutPage() {
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    authStorage.clear();
    window.dispatchEvent(new Event("jl:unauthorized"));
  }, []);

  return (
    <main className="page-shell">
      <p className="eyebrow">SSO · 单点登出</p>
      <h1>已退出登录</h1>
    </main>
  );
}
