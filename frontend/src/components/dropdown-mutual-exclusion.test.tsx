import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MultiSelect from "./multi-select";
import SingleSelect from "./single-select";

describe("JIRA-35 重新打回：多选与排序下拉互斥", () => {
  it("优先级多选下拉与排序单选下拉不会同时展开", () => {
    const view = render(
      <>
        <MultiSelect label="优先级" options={[{ value: "Low", label: "低" }]} selected={[]} onChange={vi.fn()} />
        <SingleSelect
          value=""
          options={[
            { value: "", label: "按原顺序" },
            { value: "key", label: "按编号" },
          ]}
          onChange={vi.fn()}
        />
      </>,
    );
    const details = view.container.querySelectorAll("details");
    expect(details).toHaveLength(2);

    const [priority, sort] = Array.from(details) as HTMLDetailsElement[];
    priority.open = true;
    priority.dispatchEvent(new Event("toggle"));
    sort.open = true;
    sort.dispatchEvent(new Event("toggle"));

    expect(priority.open).toBe(false);
    expect(sort.open).toBe(true);
  });

  it("排序下拉选中项后自动收起", () => {
    const onChange = vi.fn();
    const view = render(
      <SingleSelect
        value=""
        options={[
          { value: "", label: "按原顺序" },
          { value: "key", label: "按编号" },
        ]}
        onChange={onChange}
      />,
    );
    const details = view.container.querySelector("details") as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    expect(details.open).toBe(true);

    const option = Array.from(view.container.querySelectorAll("button.multi-select-option")).find(
      (button) => button.textContent === "按编号",
    ) as HTMLButtonElement;
    option.click();
    expect(onChange).toHaveBeenCalledWith("key");
    expect(details.open).toBe(false);
  });
});
