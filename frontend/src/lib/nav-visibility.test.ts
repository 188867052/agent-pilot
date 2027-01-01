import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_NAV_VISIBILITY, isNavVisible, saveNavVisibility } from "./nav-visibility";

describe("nav-visibility (AP-117)", () => {
  beforeEach(() => window.localStorage.clear());

  it("默认显示所有可配置导航链接", () => {
    expect(Object.values(DEFAULT_NAV_VISIBILITY).every(Boolean)).toBe(true);
    expect(DEFAULT_NAV_VISIBILITY["global:sites"]).toBe(true);
  });

  it("AP-293: 顶栏「设置」入口默认显示，可关闭并持久化", () => {
    expect(DEFAULT_NAV_VISIBILITY["global:settings"]).toBe(true);
    const saved = saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:settings": false });
    expect(isNavVisible(saved, "global:settings")).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:settings"]).toBe(false);
  });

  it("AP-237: 可关闭其他站点快捷链接并持久化", () => {
    const saved = saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:sites": false });
    expect(saved["global:sites"]).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:sites"]).toBe(false);
  });

  it("保存后写入 localStorage 并派发变更事件，隐藏指定链接", () => {
    const events: Event[] = [];
    window.addEventListener("jl:nav-visibility-change", (e) => events.push(e));
    const saved = saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:dashboard": false, "project:members": false });
    expect(isNavVisible(saved, "global:dashboard")).toBe(false);
    // AP-275：成员入口已移入项目设置，即使旧配置要求显示也不再出现在导航。
    expect(isNavVisible(saved, "project:members")).toBe(false);
    expect(isNavVisible(saved, "global:projects")).toBe(true);
    expect(events).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:dashboard"]).toBe(false);
  });
});
