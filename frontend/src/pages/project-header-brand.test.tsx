import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteSwitcher } from "../components/site-switcher";
import { resetSsoSitesCache } from "../lib/sites";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");
const layout = readFileSync(resolve(__dirname, "../app-layout.tsx"), "utf-8");

describe("AP-234 项目页（/AP/board）顶栏左上角显示 icon 和文字", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("顶栏不再隐藏站点品牌文字与面包屑分隔符", () => {
    expect(css).not.toMatch(/\.site-switcher\s*>\s*\.brand\s*>\s*\.brand-text\s*[,{]/);
    // 项目页顶栏仍保留面包屑分隔符规则，但没有任何针对项目页的 display:none 覆盖
    const projectOverride = css.match(
      /\.app-header:has\(>\s*\.project-tabs:not\(\.issue-project-tabs\):not\(\.global-tabs\)\)\s*\.crumb-divider\s*\{([^}]*)\}/,
    );
    expect(projectOverride).toBeNull();
  });

  it("项目页布局复用左上角站点切换器（icon + 文字），且不再渲染隐藏文字的类名", () => {
    expect(layout).toContain("<SiteSwitcher />");
    expect(layout).toMatch(/<span className="crumb-divider">\/<\/span>/);
  });

  it("站点切换器左上角渲染机器人 icon 与 Agent Pilot 文字", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })),
    );
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>,
    );
    const brand = document.querySelector(".site-switcher .brand") as HTMLElement;
    expect(brand).toBeTruthy();
    expect(brand.querySelector(".brand-mark .ap-robot-icon, .brand-mark svg")).toBeTruthy();
    const text = brand.querySelector(".brand-text") as HTMLElement;
    expect(text).toBeTruthy();
    expect(text.textContent).toBe("Agent Pilot");
    expect(screen.getByRole("link", { name: /Agent Pilot/ })).toHaveAttribute("href", "/");
  });
});
