import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_NAV_VISIBILITY, saveNavVisibility, isNavVisible } from "./nav-visibility";

describe("nav-visibility (AP-117)", () => {
  beforeEach(() => window.localStorage.clear());

  it("默认显示所有可配置导航链接", () => {
    expect(Object.values(DEFAULT_NAV_VISIBILITY).every(Boolean)).toBe(true);
  });

  it("保存后写入 localStorage 并派发变更事件，隐藏指定链接", () => {
    const events: Event[] = [];
    window.addEventListener("jl:nav-visibility-change", (e) => events.push(e));
    const saved = saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:dashboard": false, "project:members": false });
    expect(isNavVisible(saved, "global:dashboard")).toBe(false);
    expect(isNavVisible(saved, "project:members")).toBe(false);
    expect(isNavVisible(saved, "global:projects")).toBe(true);
    expect(events).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:dashboard"]).toBe(false);
  });
});
