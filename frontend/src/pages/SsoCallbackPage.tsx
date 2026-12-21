import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../app-context";

/** SSO 回跳落地页：从 URL fragment 读取本站 token（fragment 不会发到服务器），写入登录态后跳转。 */
export default function SsoCallbackPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState("正在完成单点登录…");
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    try {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const accessToken = hash.get("accessToken");
      const email = hash.get("email");
      const next = hash.get("next");
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
      if (!accessToken || !email) {
        setMessage("单点登录信息不完整，请重新登录。");
        return;
      }
      signIn(accessToken, email);
      window.history.replaceState(null, "", safeNext);
      navigate(safeNext, { replace: true });
    } catch {
      setMessage("单点登录失败，请重新登录。");
    }
  }, []);

  return (
    <main className="page-shell">
      <p className="eyebrow">SSO · 单点登录</p>
      <h1>{message}</h1>
    </main>
  );
}
