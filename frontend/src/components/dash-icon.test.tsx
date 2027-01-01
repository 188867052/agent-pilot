import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DashIcon } from "./dash-icon";

const globalSource = readFileSync(resolve(process.cwd(), "src/pages/GlobalDashboardPage.tsx"), "utf-8");
const projectSource = readFileSync(resolve(process.cwd(), "src/pages/DashboardPage.tsx"), "utf-8");

describe("AP-194 仪表盘图标", () => {
  it("图标渲染为带底色块 + 内嵌 svg，且对读屏隐藏", () => {
    const html = renderToStaticMarkup(<DashIcon name="total" />);
    expect(html).toContain("dash-icon");
    expect(html).toContain('data-dash-icon="total"');
    expect(html).toContain("<svg");
    expect(html).toContain('aria-hidden="true"');
  });

  it("全局仪表盘 4 个 KPI 卡片、6 个面板标题与完成率都带图标", () => {
    for (const name of ["total", "open", "done", "unassigned"]) {
      expect(globalSource).toContain(`<DashIcon name="${name}" />`);
    }
    for (const name of ["status", "priority", "type", "assignee", "trend", "sprint"]) {
      expect(globalSource).toContain(`<DashIcon name="${name}" />`);
    }
    expect(globalSource).toContain('<DashIcon name="completion"');
  });

  it("项目仪表盘与全局仪表盘共用同一套图标，保持视觉一致", () => {
    for (const name of [
      "total",
      "open",
      "done",
      "unassigned",
      "status",
      "priority",
      "type",
      "assignee",
      "trend",
      "sprint",
    ]) {
      expect(projectSource).toContain(`<DashIcon name="${name}" />`);
    }
    expect(projectSource).toContain('<DashIcon name="completion"');
  });
});
