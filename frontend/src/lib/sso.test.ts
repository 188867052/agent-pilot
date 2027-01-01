import { describe, expect, it } from "vitest";
import { buildLogoutReturnUrl, buildSsoLoginUrl } from "./sso";

describe("buildSsoLoginUrl", () => {
  it("覆盖服务端默认 state/next，不产生重复参数", () => {
    const url = new URL(
      buildSsoLoginUrl(
        "http://sso.local/login?clientId=agentpilot&redirectUri=http%3A%2F%2Fagent-pilot.local%2Fcallback&state=server-state&next=%2F",
        "client-state",
        "/JIRA/list",
      ),
    );

    expect(url.searchParams.getAll("state")).toEqual(["client-state"]);
    expect(url.searchParams.getAll("next")).toEqual(["/JIRA/list"]);
    expect(url.searchParams.get("clientId")).toBe("agentpilot");
    expect(url.searchParams.get("redirectUri")).toBe("http://agent-pilot.local/callback");
  });
});

describe("buildLogoutReturnUrl", () => {
  const loginUrl =
    "http://sso.local/login?clientId=agentpilot&redirectUri=http%3A%2F%2Fagent-pilot.local%2Fcallback&state=server&next=%2F";

  it("退出后直接回 SSO 登录页，带当前项目 next 与唯一 state", () => {
    const path = buildLogoutReturnUrl(loginUrl, "client-state", "/JIRA/list?search=bug");
    const url = new URL(path, "http://sso.local");
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("next")).toBe("/JIRA/list?search=bug");
    expect(url.searchParams.getAll("state")).toEqual(["client-state"]);
    expect(url.searchParams.getAll("next")).toHaveLength(1);
    expect(url.searchParams.get("clientId")).toBe("agentpilot");
  });

  it("外部地址或空路径的 next 回落到根路径，避免开放重定向", () => {
    expect(
      new URL(buildLogoutReturnUrl(loginUrl, "s", "//evil.com"), "http://sso.local").searchParams.get("next"),
    ).toBe("/");
    expect(new URL(buildLogoutReturnUrl(loginUrl, "s", ""), "http://sso.local").searchParams.get("next")).toBe("/");
  });
});
