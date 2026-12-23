import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./LoginPage";
import { AuthContext } from "../app-context";

function renderLogin() {
  return render(
    <AuthContext.Provider
      value={{ isAuthenticated: false, accountEmail: "", user: null, signIn: vi.fn(), signOut: vi.fn() }}
    >
      <MemoryRouter initialEntries={["/login?next=%2Fp%2FJIRA%2Flist"]}>
        <LoginPage />
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("LoginPage 仅 SSO 登录", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/auth/sso/config")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ enabled: true, loginUrl: "http://sso.local/login?clientId=jira&state=server&next=%2F" })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("不提供本地账号密码表单和演示账号", async () => {
    const location = { href: "", origin: "http://localhost" };
    vi.stubGlobal("location", location);
    renderLogin();
    expect(await screen.findByRole("heading", { level: 1, name: "Agent Pilot" })).toBeInTheDocument();
    expect(screen.getByText("AP")).toBeInTheDocument();
    expect(screen.queryByText("Jira Lite")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /统一身份认证/ })).toBeEnabled();
    expect(screen.queryByLabelText("邮箱")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("密码")).not.toBeInTheDocument();
    expect(screen.queryByText(/演示账号/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("配置就绪后自动进入 SSO，无需点击按钮", async () => {
    const location = { href: "", origin: "http://localhost" };
    vi.stubGlobal("location", location);
    renderLogin();
    await waitFor(() => expect(location.href).not.toBe(""));
    const url = new URL(location.href);
    expect(url.searchParams.getAll("state")).toHaveLength(1);
    expect(url.searchParams.getAll("next")).toEqual(["/p/JIRA/list"]);
    expect(sessionStorage.getItem("jl_sso_auto")).toBe("1");
    vi.unstubAllGlobals();
  });

  it("点击登录后用唯一 state 与当前 next 跳转到 SSO", async () => {
    const location = { href: "", origin: "http://localhost" };
    vi.stubGlobal("location", location);
    renderLogin();
    const button = await screen.findByRole("button", { name: /统一身份认证/ });
    button.click();
    await waitFor(() => expect(location.href).not.toBe(""));
    const url = new URL(location.href);
    expect(url.searchParams.getAll("state")).toHaveLength(1);
    expect(url.searchParams.getAll("next")).toEqual(["/p/JIRA/list"]);
    vi.unstubAllGlobals();
  });
});

describe("LoginPage 回跳项目地址", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/auth/sso/config")) {
        return {
          ok: true, status: 200,
          json: async () => ({ enabled: true, loginUrl: "http://sso.local/login?clientId=jira&state=server&next=%2F" })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("next 为默认根路径时回到之前被拦截的项目页面", async () => {
    sessionStorage.setItem("jl:login-next", "/p/JIRA/board");
    const location = { href: "", origin: "http://localhost" };
    vi.stubGlobal("location", location);
    render(
      <AuthContext.Provider
        value={{ isAuthenticated: false, accountEmail: "", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <MemoryRouter initialEntries={["/login?next=%2F"]}>
          <LoginPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    (await screen.findByRole("button", { name: /统一身份认证/ })).click();
    await waitFor(() => expect(location.href).not.toBe(""));
    expect(new URL(location.href).searchParams.get("next")).toBe("/p/JIRA/board");
    vi.unstubAllGlobals();
  });
});
