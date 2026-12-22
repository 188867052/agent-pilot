import { describe, expect, it } from "vitest";
import { buildSsoLoginUrl } from "./sso";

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
