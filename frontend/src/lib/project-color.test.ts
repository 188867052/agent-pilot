import { describe, expect, it } from "vitest";
import { projectAccentColor, projectAccentStyle } from "./project-color";

describe("projectAccentColor", () => {
  it("同一项目 Key 颜色稳定，不同项目 Key 颜色不同", () => {
    const keys = ["AP", "QUANT", "SSO", "WORKSPACE", "CLOUD", "LEDGER"];
    const colors = keys.map(projectAccentColor);
    expect(new Set(colors).size).toBe(keys.length);
    expect(projectAccentColor("ap")).toBe(projectAccentColor("AP"));
    expect(colors.every((color) => /^hsl\(\d+ 72% 46%\)$/.test(color))).toBe(true);
  });

  it("提供 CSS 变量供项目徽章统一样式", () => {
    expect(projectAccentStyle("AP")).toEqual({ "--project-accent": projectAccentColor("AP") });
  });
});
