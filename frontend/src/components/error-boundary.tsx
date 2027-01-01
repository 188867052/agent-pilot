import type { ErrorInfo, ReactNode } from "react";
import { Component } from "react";
import { reportClientError } from "../lib/client-errors";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** AP-306：全局错误边界——渲染异常不再白屏，展示原因并可上报 / 重载。 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError({
      source: "react",
      message: error.message || String(error),
      stack: `${error.stack ?? ""}\n${info.componentStack ?? ""}`,
    });
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="error-boundary" role="alert">
        <div className="error-boundary-card panel">
          <h2>页面出错了</h2>
          <p className="muted">页面渲染时发生异常，错误已自动上报。可以尝试重新加载页面。</p>
          <pre className="error-boundary-detail">{error.message || String(error)}</pre>
          <div className="error-boundary-actions">
            <button type="button" className="button primary" onClick={() => window.location.reload()}>
              重新加载
            </button>
            <a className="button ghost" href="/">
              返回首页
            </a>
          </div>
        </div>
      </div>
    );
  }
}
