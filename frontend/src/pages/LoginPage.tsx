import { useEffect, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import type { AuthResponse } from "../lib/types";

const DEMO_PASSWORD = "Passw0rd!";

const DEMO_ACCOUNTS = [
  { email: "admin@jira.local", label: "陈晓 · 项目管理员" },
  { email: "maya@jira.local", label: "Maya Patel · 管理员" },
  { email: "leo@jira.local", label: "张磊 · 成员" },
  { email: "sofia@jira.local", label: "Sofia Rossi · 成员" },
  { email: "kai@jira.local", label: "Kai Nguyen · 成员" }
];

/** next 只接受站内绝对路径，避免开放重定向。 */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default function LoginPage() {
  const { isAuthenticated, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));

  const [email, setEmail] = useState("admin@jira.local");
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [ssoLoginUrl, setSsoLoginUrl] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest<{ enabled: boolean; loginUrl: string }>("/auth/sso/config")
      .then((config) => { if (active && config.enabled) setSsoLoginUrl(config.loginUrl); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  if (isAuthenticated) return <Navigate to={next} replace />;

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!email.trim() || !password) {
      setError("请输入邮箱和密码。");
      return;
    }

    setPending(true);
    setError("");
    try {
      const response = await apiRequest<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password })
      });
      signIn(response.accessToken, response.user.email);
      navigate(next, { replace: true });
    } catch (loginError) {
      setError((loginError as Error).message);
    } finally {
      setPending(false);
    }
  };

  const useDemoAccount = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword(DEMO_PASSWORD);
  };

  return (
    <div className="login-page">
      <section className="login-hero">
        <span className="brand-mark large">JL</span>
        <h1>Jira Lite</h1>
        <p className="muted">
          一个可以真正点开用的项目管理看板：问题跟踪、拖拽工作流、迭代规划与数据报表。
        </p>
        <ul className="login-features">
          <li>看板拖拽改状态，列即工作流</li>
          <li>列表筛选 + Backlog / Sprint 规划</li>
          <li>评论、附件与仪表盘统计</li>
        </ul>
      </section>

      <section className="login-card">
        <h2>登录</h2>
        <p className="muted">演示账号已准备好，直接登录即可体验。</p>

        <form className="form-stack" onSubmit={submit}>
          <label className="field">
            <span>邮箱</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label className="field">
            <span>密码</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
            />
          </label>

          {error ? <p className="form-error">{error}</p> : null}

          <button type="submit" className="button primary block" disabled={pending}>
            {pending ? "登录中…" : "登录"}
          </button>
        </form>

        {ssoLoginUrl ? (
          <button
            type="button"
            className="button primary block sso-entry"
            onClick={() => {
              const state = Math.random().toString(36).slice(2);
              sessionStorage.setItem("jl_sso_state", state);
              window.location.href = `${ssoLoginUrl}&state=${encodeURIComponent(state)}&next=${encodeURIComponent(next)}`;
            }}
          >
            使用统一身份认证（SSO）登录
          </button>
        ) : null}

        <div className="demo-accounts">
          <p className="eyebrow">演示账号（密码 {DEMO_PASSWORD}）</p>
          <div className="demo-account-list">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.email}
                type="button"
                className={`demo-account${email === account.email ? " selected" : ""}`}
                onClick={() => useDemoAccount(account.email)}
              >
                <strong>{account.label}</strong>
                <span className="muted">{account.email}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
