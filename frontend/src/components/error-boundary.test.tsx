import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ErrorBoundary from "./error-boundary";

vi.mock("../lib/client-errors", () => ({
  reportClientError: vi.fn(),
}));

import type { ReactNode } from "react";
import { reportClientError } from "../lib/client-errors";

function Explode(): ReactNode {
  throw new Error("render exploded");
}

describe("AP-306 全局错误边界", () => {
  it("渲染异常时展示兜底 UI 并上报错误", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Explode />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("页面出错了");
    expect(alert.textContent).toContain("render exploded");
    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({ source: "react", message: "render exploded" }),
    );
    consoleError.mockRestore();
  });

  it("正常子树原样渲染", () => {
    render(
      <ErrorBoundary>
        <p>正常内容</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("正常内容")).toBeTruthy();
  });
});
