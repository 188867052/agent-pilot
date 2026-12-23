import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { buildSsoLoginUrl } from "../lib/sso";

/** next 只接受站内绝对路径，避免开放重定向。 */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default function LoginPage() {
  const { isAuthenticated } = useAuth();
  const [params] = useSearchParams();
  const rawNext = params.get("next");
  let savedNext = "";
  try {
    savedNext = sessionStorage.getItem("jl:login-next") ?? "";
  } catch {
    savedNext = "";
  }
  const next = safeNext(rawNext && rawNext !== "/" ? rawNext : savedNext || rawNext);

  const [config, setConfig] = useState<{ enabled: boolean; loginUrl: string } | null>(null);
  const [configError, setConfigError] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest<{ enabled: boolean; loginUrl: string }>("/auth/sso/config")
      .then((value) => { if (active) setConfig(value); })
      .catch(() => { if (active) setConfigError("无法获取统一身份认证配置，请稍后重试或联系管理员。"); });
    return () => { active = false; };
  }, []);

  if (isAuthenticated) return <Navigate to={next} replace />;

  const startSsoLogin = () => {
    if (!config?.enabled || !config.loginUrl) return;
    const state = Math.random().toString(36).slice(2);
    sessionStorage.setItem("jl_sso_state", state);
    try {
      sessionStorage.setItem("jl_sso_auto", "1");
    } catch {
      // 隐私模式下不可写，兜底按钮仍可使用。
    }
    window.location.href = buildSsoLoginUrl(config.loginUrl, state, next);
  };

  // 仅 SSO：配置就绪后自动进入统一身份认证，不再停留在本站登录页等待点击。
  // 回调失败回到本站时标记已存在，停止自动跳转，避免循环并显示兜底按钮。
  useEffect(() => {
    if (!config?.enabled || !config.loginUrl || isAuthenticated) return;
    let auto = false;
    try {
      auto = sessionStorage.getItem("jl_sso_auto") !== "1";
    } catch {
      auto = false;
    }
    if (auto) startSsoLogin();
  }, [config, isAuthenticated]);

  return (
    <div className="login-page">
      <section className="login-hero">
        <span className="brand-mark large">AP</span>
        <h1>Agent Pilot</h1>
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
        <p className="muted">本站点仅支持统一身份认证（SSO），请使用公司账号登录。</p>

        {configError ? <p className="form-error">{configError}</p> : null}
        {config && !config.enabled ? (
          <p className="form-error">统一身份认证当前未启用，请联系管理员。</p>
        ) : null}

        <button
          type="button"
          className="button primary block sso-entry"
          disabled={!config?.enabled || !config.loginUrl}
          onClick={startSsoLogin}
        >
          {config ? "使用统一身份认证（SSO）登录" : "正在加载登录方式…"}
        </button>
      </section>
    </div>
  );
}
