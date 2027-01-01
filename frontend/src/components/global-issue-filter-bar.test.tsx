import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import GlobalIssueFilterBar, { type FilterChip, type GlobalIssueFilterBarProps } from "./global-issue-filter-bar";

/** AP-302：全局 issue 列表筛选区——常用一行 + 更多筛选折叠 + 已选 chip + 窄屏折叠按钮计数。 */
function buildProps(overrides: Partial<GlobalIssueFilterBarProps> = {}): GlobalIssueFilterBarProps {
  return {
    searchText: "",
    onSearchChange: vi.fn(),
    projectKeys: ["AP", "WS"],
    statusOptions: [
      { value: "Todo", label: "待办" },
      { value: "PendingRelease", label: "待发布" },
    ],
    assigneeOptions: ["Agent", "管理员"],
    typeOptions: [
      { value: "Task", label: "任务" },
      { value: "Bug", label: "缺陷" },
    ],
    priorityOptions: [
      { value: "High", label: "高" },
      { value: "Medium", label: "中" },
    ],
    selectedProjects: [],
    onProjectsChange: vi.fn(),
    selectedStatuses: [],
    onStatusesChange: vi.fn(),
    selectedAssignees: [],
    onAssigneesChange: vi.fn(),
    selectedTypes: [],
    onTypesChange: vi.fn(),
    selectedPriorities: [],
    onPrioritiesChange: vi.fn(),
    unassignedOnly: false,
    onUnassignedChange: vi.fn(),
    dateType: "created",
    onDateTypeChange: vi.fn(),
    createdFrom: "",
    createdTo: "",
    onFromChange: vi.fn(),
    onToChange: vi.fn(),
    activeFilterCount: 0,
    chips: [],
    onClear: vi.fn(),
    ...overrides,
  };
}

describe("AP-302 GlobalIssueFilterBar", () => {
  it("常用条件默认展示，类型/优先级/仅看未分配/时间范围收进「更多筛选」", () => {
    render(<GlobalIssueFilterBar {...buildProps()} />);
    expect(screen.getByLabelText("搜索所有项目 issue")).toBeInTheDocument();
    expect(screen.getAllByText(/全部项目/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/全部状态/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/全部负责人/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/全部类型/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("时间类型")).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "更多筛选" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText(/全部类型/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/全部优先级/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("仅看未分配")).toBeInTheDocument();
    expect(screen.getByLabelText("时间类型")).toBeInTheDocument();
  });

  it("「更多筛选」按钮显示已选的非常用条件数量", () => {
    render(
      <GlobalIssueFilterBar
        {...buildProps({
          selectedTypes: ["Bug"],
          selectedPriorities: ["High", "Medium"],
          unassignedOnly: true,
          dateType: "updated",
          createdFrom: "2026-12-01",
          createdTo: "2026-12-29",
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "更多筛选 (7)" })).toBeInTheDocument();
  });

  it("已选条件以 chip 展示且可单个移除", () => {
    const onRemoveProject = vi.fn();
    const onRemoveSearch = vi.fn();
    const chips: FilterChip[] = [
      { key: "search", label: "关键字：超时", onRemove: onRemoveSearch },
      { key: "project-AP", label: "项目：AP", onRemove: onRemoveProject },
    ];
    render(<GlobalIssueFilterBar {...buildProps({ chips, activeFilterCount: 2 })} />);
    const group = screen.getByLabelText("已选筛选条件");
    expect(group).toHaveTextContent("关键字：超时");
    expect(group).toHaveTextContent("项目：AP");
    fireEvent.click(screen.getByRole("button", { name: "移除筛选 项目：AP" }));
    expect(onRemoveProject).toHaveBeenCalledTimes(1);
    expect(onRemoveSearch).not.toHaveBeenCalled();
  });

  it("窄屏折叠按钮显示已选条件数并可展开收起筛选面板", () => {
    const { container } = render(<GlobalIssueFilterBar {...buildProps({ activeFilterCount: 3 })} />);
    const toggle = screen.getByRole("button", { name: "筛选，已选 3 个筛选条件" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const section = container.querySelector(".filter-bar");
    expect(section).not.toHaveClass("is-open");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(section).toHaveClass("is-open");
    fireEvent.click(toggle);
    expect(section).not.toHaveClass("is-open");
  });

  it("AP-366：按 Enter 或点击搜索按钮提交搜索，不随输入自动提交", () => {
    const onSearchSubmit = vi.fn();
    const onSearchChange = vi.fn();
    render(<GlobalIssueFilterBar {...buildProps({ onSearchSubmit, onSearchChange })} />);
    fireEvent.change(screen.getByLabelText("搜索所有项目 issue"), { target: { value: "AP-366" } });
    expect(onSearchChange).toHaveBeenCalledWith("AP-366");
    expect(onSearchSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByLabelText("搜索所有项目 issue"), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "提交搜索" }));
    expect(onSearchSubmit).toHaveBeenCalledTimes(2);
  });
});
