import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import RequireAuth from "./require-auth";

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
          <Route path="/login" element={<div>login page</div>} />
          <Route element={<RequireAuth />}>
            <Route path="/p/:projectKey/board" element={<div>board page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("RequireAuth", () => {
  it("未登录时跳转到登录页", () => {
    renderGuard(false);
    expect(screen.getByText("login page")).toBeInTheDocument();
  });

  it("已登录时渲染受保护内容", () => {
    renderGuard(true);
    expect(screen.getByText("board page")).toBeInTheDocument();
  });
});
