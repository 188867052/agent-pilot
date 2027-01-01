import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { notifyApiError } from "../lib/error-notifications";
import { ToastProvider, useToast } from "./toast-provider";

function Trigger() {
  const { pushToast } = useToast();
  return (
    <button type="button" onClick={() => pushToast("保存成功", { kind: "success" })}>
      触发
    </button>
  );
}

describe("AP-306 全局 Toast", () => {
  it("useToast 展示消息与样式类", () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "触发" }));
    expect(screen.getByRole("status").textContent).toContain("保存成功");
  });

  it("接口失败通知以 alert 展示并携带可复制的 X-Correlation-Id", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    notifyApiError({ message: "请求失败 (500)", status: 500, correlationId: "corr-abc-123", path: "/issues" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("请求失败 (500)");
    expect(alert.textContent).toContain("corr-abc-123");
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    expect(writeText).toHaveBeenCalledWith("corr-abc-123");
  });
});
