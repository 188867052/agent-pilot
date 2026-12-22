import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MultiSelect from "./multi-select";

const options = [
  { value: "Task", label: "任务" },
  { value: "Story", label: "故事" }
];

describe("MultiSelect", () => {
  it("可以勾选多个选项并全部清空", () => {
    const onChange = vi.fn();
    const view = render(<MultiSelect label="类型" options={options} selected={[]} onChange={onChange} />);

    fireEvent.click(screen.getByText("任务"));
    expect(onChange).toHaveBeenLastCalledWith(["Task"]);

    view.rerender(<MultiSelect label="类型" options={options} selected={["Task"]} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("任务"));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("选中多个时摘要显示数量", () => {
    render(<MultiSelect label="类型" options={options} selected={["Task", "Story"]} onChange={vi.fn()} />);
    expect(screen.getByText(/类型 · 已选 2 项/)).toBeInTheDocument();
    expect(screen.getByLabelText("任务")).toBeChecked();
    expect(screen.getByLabelText("故事")).toBeChecked();
  });
});
