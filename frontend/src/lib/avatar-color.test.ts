import { describe, expect, it } from "vitest";
import { avatarColorFor, DEFAULT_AVATAR_COLOR } from "./avatar-color";

describe("avatarColorFor（AP-123 头像按邮箱取色）", () => {
  it("同一邮箱始终得到同一种颜色", () => {
    expect(avatarColorFor({ email: "agent@sso.com" })).toBe(avatarColorFor({ email: "agent@sso.com" }));
  });

  it("邮箱大小写与首尾空格不影响取色", () => {
    expect(avatarColorFor({ email: "  Agent@SSO.com " })).toBe(avatarColorFor({ email: "agent@sso.com" }));
  });

  it("同一批账号之间颜色互不相同", () => {
    const emails = [
      "admin@sso.com",
      "agent@sso.com",
      "admin@jira.local",
      "maya@jira.local",
      "leo@jira.local",
      "sofia@jira.local",
      "kai@jira.local",
      "542153354@qq.com",
      "demo@sso.com",
    ];
    const colors = emails.map((email) => avatarColorFor({ email }));
    colors.forEach((color) => {
      expect(color).toMatch(/^hsl\(\d+ \d+% \d+%\)$/);
    });
    expect(new Set(colors).size).toBe(emails.length);
  });

  it("没有邮箱时退回接口给的 avatarColor，再退回默认色", () => {
    expect(avatarColorFor({ email: null, avatarColor: "#123456" })).toBe("#123456");
    expect(avatarColorFor({ displayName: "未分配" } as never)).toBe(DEFAULT_AVATAR_COLOR);
    expect(avatarColorFor(null)).toBe(DEFAULT_AVATAR_COLOR);
  });

  it("接口 avatarColor 与邮箱同时存在时以邮箱计算结果为准", () => {
    expect(avatarColorFor({ email: "agent@sso.com", avatarColor: "#2563eb" })).toBe(
      avatarColorFor({ email: "agent@sso.com" }),
    );
  });
});
