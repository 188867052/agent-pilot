import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MultiSelect from "../components/multi-select";
import SingleSelect from "../components/single-select";
import { DROPDOWN_LEAVE_DELAY_MS } from "./dropdown-registry";

function renderFilters() {
  return render(
    <div>
      <MultiSelect label="状态" options={[{ value: "To Do", label: "To Do" }]} selected={[]} onChange={vi.fn()} />
      <SingleSelect
        value=""
        options={[
          { value: "", label: "按原顺序" },
          { value: "key", label: "按编号" },
        ]}
        onChange={vi.fn()}
      />
      <button type="button">其他区域</button>
    </div>,
  );
}

function openFirst(view: ReturnType<typeof render>) {
  const details = view.container.querySelectorAll("details") as NodeListOf<HTMLDetailsElement>;
  act(() => {
    details[0].open = true;
    details[0].dispatchEvent(new Event("toggle"));
  });
  return details;
}

describe("AP-106 筛选下拉移出与点击外部收起", () => {
  afterEach(() => vi.useRealTimers());

  it("点击其他地方收起已展开的多选下拉", () => {
    const view = renderFilters();
    const details = openFirst(view);
    expect(details[0].open).toBe(true);

    fireEvent.pointerDown(screen.getByRole("button", { name: "其他区域" }));
    expect(details[0].open).toBe(false);
  });

  it("程序化点击其他区域也收起下拉", () => {
    const view = renderFilters();
    const details = openFirst(view);
    act(() => {
      screen.getByRole("button", { name: "其他区域" }).click();
    });
    expect(details[0].open).toBe(false);
  });

  it("鼠标移出下拉并停留后收起，移回则取消收起", () => {
    vi.useFakeTimers();
    const view = renderFilters();
    const details = openFirst(view);
    const first = details[0];

    fireEvent.mouseLeave(first);
    act(() => vi.advanceTimersByTime(DROPDOWN_LEAVE_DELAY_MS - 20));
    expect(first.open).toBe(true);
    fireEvent.mouseEnter(first);
    act(() => vi.advanceTimersByTime(DROPDOWN_LEAVE_DELAY_MS + 50));
    expect(first.open).toBe(true);

    fireEvent.mouseLeave(first);
    act(() => vi.advanceTimersByTime(DROPDOWN_LEAVE_DELAY_MS + 20));
    expect(first.open).toBe(false);
  });

  it("单选排序下拉同样支持移出与点击外部收起", () => {
    const view = renderFilters();
    const details = view.container.querySelectorAll("details") as NodeListOf<HTMLDetailsElement>;
    act(() => {
      details[1].open = true;
      details[1].dispatchEvent(new Event("toggle"));
    });
    expect(details[1].open).toBe(true);

    vi.useFakeTimers();
    fireEvent.mouseLeave(details[1]);
    act(() => vi.advanceTimersByTime(DROPDOWN_LEAVE_DELAY_MS + 20));
    expect(details[1].open).toBe(false);

    act(() => {
      details[1].open = true;
      details[1].dispatchEvent(new Event("toggle"));
    });
    fireEvent.pointerDown(screen.getByRole("button", { name: "其他区域" }));
    expect(details[1].open).toBe(false);
  });
});
