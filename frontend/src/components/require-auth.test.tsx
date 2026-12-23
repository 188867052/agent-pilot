import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import RequireAuth from "./require-auth";
import { redirectToSso } from "../lib/sso";

vi.mock("../lib/sso", () => ({
  redirectToSso: vi.fn(async () => undefined)
}));

function renderGuard(isAuthenticated: boolean, initialPath = "/p/DEMO/board") {
  return render(
    <AuthContext.Provider
      value={{
        isAuthenticated,
        accountEmail: isAuthenticated ? "admin@jira.local" : "",
        user: null,
        signIn: vi.fn(),
        signOut: vi.fn()
      }}
    >
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route path="/p/:projectKey/board" element={<div>board page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("RequireAuth", () => {
  afterEach(() => vi.clearAllMocks());

  it("未登录时直接跳转 SSO 而不展示站内登录页", () => {
    renderGuard(false);
    expect(redirectToSso).toHaveBeenCalledWith("/p/DEMO/board");
    expect(screen.queryByText("login page")).toBeNull();
    expect(screen.getByText(/统一身份认证/)).toBeInTheDocument();
  });

  it("已登录时渲染受保护内容", () => {
    renderGuard(true);
    expect(screen.getByText("board page")).toBeInTheDocument();
    expect(redirectToSso).not.toHaveBeenCalled();
  });
});
