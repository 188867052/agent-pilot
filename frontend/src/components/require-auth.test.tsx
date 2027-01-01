import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { redirectToSso } from "../lib/sso";
import RequireAuth from "./require-auth";

vi.mock("../lib/sso", () => ({
  redirectToSso: vi.fn(async () => undefined),
}));

function renderGuard(isAuthenticated: boolean, initialPath = "/DEMO/board", signingOut = false) {
  return render(
    <AuthContext.Provider
      value={{
        isAuthenticated,
        accountEmail: isAuthenticated ? "admin@jira.local" : "",
        user: null,
        signingOut,
        signIn: vi.fn(),
        signOut: vi.fn(),
      }}
    >
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route path="/:projectKey/board" element={<div>board page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe("RequireAuth", () => {
  afterEach(() => vi.clearAllMocks());

  it("未登录时直接跳转 SSO 而不展示站内登录页", () => {
    renderGuard(false);
    expect(redirectToSso).toHaveBeenCalledWith("/DEMO/board");
    expect(screen.queryByText("login page")).toBeNull();
    expect(screen.getByText(/统一身份认证/)).toBeInTheDocument();
  });

  it("已登录时渲染受保护内容", async () => {
    renderGuard(true);
    // AP-253：先等界面配置加载完成，再渲染受保护页面。
    expect(await screen.findByText("board page")).toBeInTheDocument();
    expect(redirectToSso).not.toHaveBeenCalled();
  });

  it("全局登出过程中不抢先跳转 SSO 登录页，避免中止 /logout", () => {
    renderGuard(false, "/DEMO/board", true);
    expect(redirectToSso).not.toHaveBeenCalled();
    expect(screen.getByText(/正在退出所有系统/)).toBeInTheDocument();
  });
});
