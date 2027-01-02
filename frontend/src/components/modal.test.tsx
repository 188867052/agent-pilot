import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Modal from "./modal";

describe("Modal 宽度 (AP-232)", () => {
  it("extraWide 时附加 modal-xwide，使复制 / 编辑问题弹窗更宽", () => {
    render(
      <Modal title="复制问题" onClose={vi.fn()} wide extraWide>
        <p>内容</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "复制问题" });
    expect(dialog.className).toContain("modal-wide");
    expect(dialog.className).toContain("modal-xwide");
  });

  it("普通 wide 弹窗不带 modal-xwide", () => {
    render(
      <Modal title="其他弹窗" onClose={vi.fn()} wide>
        <p>内容</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog", { name: "其他弹窗" }).className).not.toContain("modal-xwide");
  });
});

describe("Modal 遮罩层全屏 (AP-393)", () => {
  it("遮罩通过 portal 挂载到 document.body，不受设置页 contain: paint 容器约束", () => {
    const { container } = render(
      <div className="nav-settings-main" style={{ contain: "paint" }}>
        <Modal title="错误详情" onClose={vi.fn()}>
          <p>内容</p>
        </Modal>
      </div>,
    );
    const backdrop = document.querySelector(".modal-backdrop");
    expect(backdrop).not.toBeNull();
    // 不再挂载在设置内容容器内，而是直接挂到 body（固定定位以视口为包含块 → 全屏遮罩）
    expect(container.querySelector(".modal-backdrop")).toBeNull();
    expect(backdrop?.parentElement).toBe(document.body);
    expect(document.querySelector(".nav-settings-main .modal-backdrop")).toBeNull();
  });
});
