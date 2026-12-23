import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ExcelIcon from "./excel-icon";

describe("AP-109 Excel 图标", () => {
  it("渲染绿色表格文件 SVG 且对读屏隐藏", () => {
    const { container } = render(<ExcelIcon />);
    const svg = container.querySelector("svg.excel-icon");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg?.querySelector("path[stroke='#1e7e43']")).not.toBeNull();
    expect(screen.queryByText("Excel")).toBeNull();
  });
});
