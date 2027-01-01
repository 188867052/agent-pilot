import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmProvider, useConfirm } from "./confirm-provider";

function Harness({ danger = false }: { danger?: boolean }) {
  const confirm = useConfirm();
  const [result, setResult] = useState<string>("未触发");

  return (
    <>
      <button
        type="button"
        onClick={async () => {
          const ok = await confirm({ message: "确定执行这个危险操作？", danger, confirmLabel: "确定删除" });
          setResult(ok ? "已确认" : "已取消");
        }}
      >
        触发确认
      </button>
      <span data-testid="result">{result}</span>
    </>
  );
}

function renderHarness(danger = false) {
  return render(
    <ConfirmProvider>
      <Harness danger={danger} />
    </ConfirmProvider>,
  );
}

describe("ConfirmProvider", () => {
  it("不使用浏览器原生 confirm，改为应用内对话框", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm").mockImplementation(() => true);
    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "触发确认" }));

    expect(await screen.findByRole("dialog", { name: "请确认" })).toBeInTheDocument();
    expect(screen.getByText("确定执行这个危险操作？")).toBeInTheDocument();
    expect(nativeConfirm).not.toHaveBeenCalled();
    nativeConfirm.mockRestore();
  });

  it("点确定返回 true", async () => {
    renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "触发确认" }));
    fireEvent.click(await screen.findByRole("button", { name: "确定删除" }));

    await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent("已确认"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("点取消返回 false", async () => {
    renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "触发确认" }));
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));

    await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent("已取消"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("按 Escape 关闭对话框并返回 false", async () => {
    renderHarness();
    fireEvent.click(screen.getByRole("button", { name: "触发确认" }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(screen.getByTestId("result")).toHaveTextContent("已取消"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("危险操作使用红色实心确认按钮", async () => {
    renderHarness(true);
    fireEvent.click(screen.getByRole("button", { name: "触发确认" }));
    const button = await screen.findByRole("button", { name: "确定删除" });
    expect(button).toHaveClass("danger-solid");
  });
});
