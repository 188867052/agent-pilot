import { useState } from "react";
import MultiSelect from "./multi-select";

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

export interface GlobalIssueFilterBarProps {
  searchText: string;
  onSearchChange: (value: string) => void;
  /** AP-366：按 Enter 或点击「搜索」时提交，避免逐字输入触发后端查询 */
  onSearchSubmit?: () => void;
  projectKeys: string[];
  statusOptions: FilterOption[];
  assigneeOptions: string[];
  typeOptions: FilterOption[];
  priorityOptions: FilterOption[];
  selectedProjects: string[];
  onProjectsChange: (values: string[]) => void;
  selectedStatuses: string[];
  onStatusesChange: (values: string[]) => void;
  selectedAssignees: string[];
  onAssigneesChange: (values: string[]) => void;
  selectedTypes: string[];
  onTypesChange: (values: string[]) => void;
  selectedPriorities: string[];
  onPrioritiesChange: (values: string[]) => void;
  unassignedOnly: boolean;
  onUnassignedChange: (value: boolean) => void;
  dateType: "created" | "updated";
  onDateTypeChange: (value: "created" | "updated") => void;
  createdFrom: string;
  createdTo: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  activeFilterCount: number;
  chips: FilterChip[];
  onClear: () => void;
}

/**
 * AP-302：全局 issue 列表筛选区。
 * - 常用条件（关键字 / 项目 / 状态 / 负责人）固定一行，其余收进「更多筛选」；
 * - 已选条件以可单个移除的 chip 展示；
 * - < 1280px 时整块折叠为一个带已选条件数的按钮。
 */
export default function GlobalIssueFilterBar(props: GlobalIssueFilterBarProps) {
  const initialMoreCount =
    props.selectedTypes.length +
    props.selectedPriorities.length +
    (props.unassignedOnly ? 1 : 0) +
    (props.dateType === "updated" ? 1 : 0) +
    (props.createdFrom ? 1 : 0) +
    (props.createdTo ? 1 : 0);
  // AP-302：URL / 已保存偏好里带有非常用筛选条件时默认展开「更多筛选」，让已选条件可见。
  const [moreOpen, setMoreOpen] = useState(initialMoreCount > 0);
  const [panelOpen, setPanelOpen] = useState(false);

  const moreFilterCount =
    props.selectedTypes.length +
    props.selectedPriorities.length +
    (props.unassignedOnly ? 1 : 0) +
    (props.dateType === "updated" ? 1 : 0) +
    (props.createdFrom ? 1 : 0) +
    (props.createdTo ? 1 : 0);

  return (
    <section
      className={`filter-bar global-filter-bar panel${panelOpen ? " is-open" : ""}`}
      aria-label="全局 issue 筛选"
    >
      <button
        type="button"
        className="filter-collapse-toggle"
        aria-expanded={panelOpen}
        aria-controls="global-filter-body"
        aria-label={`筛选，已选 ${props.activeFilterCount} 个筛选条件`}
        onClick={() => setPanelOpen((open) => !open)}
      >
        <span>筛选</span>
        <span className="filter-count" aria-hidden="true">
          {props.activeFilterCount}
        </span>
      </button>
      <div className="filter-bar-body" id="global-filter-body">
        <div className="filter-row filter-row-primary">
          <input
            className="filter-search"
            aria-label="搜索所有项目 issue"
            placeholder="搜索标题、编号、描述或评论…"
            value={props.searchText}
            onChange={(event) => props.onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                props.onSearchSubmit?.();
              }
            }}
          />
          {props.onSearchSubmit ? (
            <button type="button" className="button primary small" aria-label="提交搜索" onClick={props.onSearchSubmit}>
              搜索
            </button>
          ) : null}
          <MultiSelect
            label="项目"
            options={props.projectKeys.map((key) => ({ value: key, label: key }))}
            selected={props.selectedProjects}
            onChange={props.onProjectsChange}
          />
          <MultiSelect
            label="状态"
            options={props.statusOptions}
            selected={props.selectedStatuses}
            onChange={props.onStatusesChange}
          />
          <MultiSelect
            label="负责人"
            options={props.assigneeOptions.map((name) => ({ value: name, label: name }))}
            selected={props.selectedAssignees}
            onChange={props.onAssigneesChange}
          />
          <button
            type="button"
            className={`button ghost small filter-more-toggle${moreOpen ? " active" : ""}`}
            aria-expanded={moreOpen}
            aria-controls="global-filter-more"
            onClick={() => setMoreOpen((open) => !open)}
          >
            更多筛选{moreFilterCount > 0 ? ` (${moreFilterCount})` : ""}
          </button>
          <button type="button" className="button ghost small" onClick={props.onClear}>
            清空筛选
          </button>
        </div>
        {moreOpen ? (
          <div className="filter-row filter-row-more" id="global-filter-more">
            <MultiSelect
              label="类型"
              options={props.typeOptions}
              selected={props.selectedTypes}
              onChange={props.onTypesChange}
            />
            <MultiSelect
              label="优先级"
              options={props.priorityOptions}
              selected={props.selectedPriorities}
              onChange={props.onPrioritiesChange}
            />
            <label className="checkbox">
              <input
                type="checkbox"
                checked={props.unassignedOnly}
                onChange={(event) => props.onUnassignedChange(event.target.checked)}
              />
              仅看未分配
            </label>
            <select
              aria-label="时间类型"
              title="From / To 按哪个时间字段筛选"
              value={props.dateType}
              onChange={(event) => props.onDateTypeChange(event.target.value === "updated" ? "updated" : "created")}
            >
              <option value="created">创建时间</option>
              <option value="updated">更新时间</option>
            </select>
            <div
              className="date-range-filter"
              role="group"
              aria-label={props.dateType === "updated" ? "更新时间范围" : "创建时间范围"}
            >
              <label className="date-range-field">
                <span>From</span>
                <input
                  type="date"
                  aria-label="From"
                  value={props.createdFrom}
                  max={props.createdTo || undefined}
                  onChange={(event) => props.onFromChange(event.target.value)}
                />
              </label>
              <label className="date-range-field">
                <span>To</span>
                <input
                  type="date"
                  aria-label="To"
                  value={props.createdTo}
                  min={props.createdFrom || undefined}
                  onChange={(event) => props.onToChange(event.target.value)}
                />
              </label>
            </div>
          </div>
        ) : null}
        {props.chips.length > 0 ? (
          <div className="filter-chips" role="group" aria-label="已选筛选条件">
            {props.chips.map((chip) => (
              <span className="filter-chip" key={chip.key}>
                <span>{chip.label}</span>
                <button type="button" aria-label={`移除筛选 ${chip.label}`} onClick={chip.onRemove}>
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
