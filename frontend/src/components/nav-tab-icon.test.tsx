import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import NavTabIcon from "./nav-tab-icon";

describe("AP-293 顶部视图导航图标", () => {
  it.each(["board", "list", "backlog", "dashboard", "settings"] as const)("%s 渲染 14px 线性图标", (kind) => {
    const { container } = render(<NavTabIcon kind={kind} />);
    const svg = container.querySelector("svg.tab-icon");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("width", "14");
    expect(svg?.childNodes.length).toBeGreaterThan(0);
  });
});
