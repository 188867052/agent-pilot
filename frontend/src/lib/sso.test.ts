import { describe, expect, it } from "vitest";
import { buildLogoutReturnUrl, buildSsoLoginUrl } from "./sso";

describe("buildSsoLoginUrl", () => {
  it("覆盖服务端默认 state/next，不产生重复参数", () => {
    const url = new URL(buildSsoLoginUrl(
      "http://sso.local/login?clientId=jira&redirectUri=http%3A%2F%2Fjira.local%2Fcallback&state=server-state&next=%2F",
      "client-state",
      "/p/JIRA/list"
    ));

    expect(url.searchParams.getAll("state")).toEqual(["client-state"]);
    expect(url.searchParams.getAll("next")).toEqual(["/p/JIRA/list"]);
    expect(url.searchParams.get("clientId")).toBe("jira");
    expect(url.searchParams.get("redirectUri")).toBe("http://jira.local/callback");
  });
});

describe("buildLogoutReturnUrl", () => {
  it("退出时带上当前项目地址，登录后可直达原项目", () => {
    const url = new URL(buildLogoutReturnUrl("http://jira.local", "/p/JIRA/list?search=bug"));
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("next")).toBe("/p/JIRA/list?search=bug");
  });

  it("非项目路径或外部地址不带 next，回落到项目选择页", () => {
    expect(buildLogoutReturnUrl("http://jira.local", "/")).toBe("http://jira.local/login");
    expect(buildLogoutReturnUrl("http://jira.local", "//evil.com")).toBe("http://jira.local/login");
  });
});
