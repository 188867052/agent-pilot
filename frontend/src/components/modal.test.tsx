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
