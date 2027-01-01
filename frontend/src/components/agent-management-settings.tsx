import { useContext, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../api";
import { AuthContext } from "../app-context";
import { useActiveTab } from "../lib/active-tab";
import { ALL_AGENT_PROJECT_ROLES, normalizeAgentRole, useAgentRoles } from "../lib/agent-roles";
import { formatListTime, parseServerDate } from "../lib/format";
import { paginate } from "../lib/pagination";
import { useSettingsPageSize } from "../lib/settings-pagination";
import { useConfirm } from "./confirm-provider";

type AgentItem = {
  id: number;
  name: string;
  agentType: string;
  status: string;
  currentIssueKey: string | null;
  currentTask: string | null;
  workStartedAtUtc: string | null;
  durationSeconds: number;
  lastHeartbeatAtUtc: string;
  updatedAtUtc: string;
  pendingCommands?: number;
  displayName?: string | null;
  prompt?: string;
  useRoleDefaultPrompt?: boolean;
  sourceAgentName?: string | null;
};

type AgentConfigItem = {
  id: number;
  name: string;
  displayName: string;
  agentType: string;
  prompt: string;
  useRoleDefaultPrompt: boolean;
  sourceAgentName: string | null;
};

type RolePromptItem = {
  role: string;
  prompt: string;
};

/** AP-384 返工：配置与实时状态合并后的单一表格行。 */
type ManagedAgentRow = {
  name: string;
  displayName: string;
  role: string;
  promptSource: string;
  status: string;
  currentIssueKey: string | null;
  currentTask: string | null;
  workStartedAtUtc: string | null;
  durationSeconds: number;
  lastHeartbeatAtUtc: string;
  configId: number | null;
  prompt: string;
  useRoleDefaultPrompt: boolean;
};

const AGENT_PAGE_SIZE_OPTIONS = [10, 20, 50];

const AGENT_STATUS_LABEL: Record<string, string> = {
  working: "工作中",
  idle: "空闲",
  stopped: "已停止",
  offline: "离线",
};

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(rest)}`;
}

function formatClock(iso: string | null): string {
  const date = parseServerDate(iso);
  if (!date) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

/**
 * AP-211 / AP-295：全局设置「Agent 状态」。
 * AP-384（管理员评论 #3378）：Agent 配置与实时状态合并为一张表，编辑与复制新增均在弹窗中完成，
 * 并列出全部默认项目角色的默认提示词；MCP 服务页的「活跃 Agent」表已移除（#3379）。
 */
export default function AgentManagementSettings() {
  const tabActive = useActiveTab();
  const confirm = useConfirm();
  // AP-374：清理离线 Agent 是平台级写操作，仅平台管理员可见入口（后端同样校验，非管理员返回 403）。
  const isPlatformAdmin = useContext(AuthContext)?.user?.isPlatformAdmin === true;
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [page, setPage] = useState(1);
  const [pageSize, savePageSize] = useSettingsPageSize("agentManagement");
  const [purging, setPurging] = useState(false);
  const [purgeNotice, setPurgeNotice] = useState("");
  const [purgeError, setPurgeError] = useState("");
  // AP-364：项目角色字典（UI 可配置）与角色筛选。
  const [enabledRoles, saveEnabledRoles] = useAgentRoles();
  const [roleFilter, setRoleFilter] = useState("");
  const [roleEditorOpen, setRoleEditorOpen] = useState(false);
  const [roleDraft, setRoleDraft] = useState<string[]>([]);
  // AP-384：Agent 配置与角色默认提示词。
  const [configs, setConfigs] = useState<AgentConfigItem[]>([]);
  const [rolePrompts, setRolePrompts] = useState<RolePromptItem[]>([]);
  const [rolePromptEditing, setRolePromptEditing] = useState<string | null>(null);
  const [rolePromptDraft, setRolePromptDraft] = useState("");
  const [configNotice, setConfigNotice] = useState("");
  const [configError, setConfigError] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<"edit" | "add" | "copy">("edit");
  const [editorId, setEditorId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftDisplayName, setDraftDisplayName] = useState("");
  const [draftRole, setDraftRole] = useState<string>(ALL_AGENT_PROJECT_ROLES[2]);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftUseDefault, setDraftUseDefault] = useState(false);
  const [draftCopyFrom, setDraftCopyFrom] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [savingRolePrompt, setSavingRolePrompt] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const agentList = await apiRequest<AgentItem[]>("/agents", { signal: controller.signal });
        if (!active) return;
        setAgents(agentList ?? []);
        setError("");
      } catch (requestError) {
        if (!active || (requestError as Error).name === "AbortError") return;
        setError((requestError as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    // AP-330：页面不可见（隐藏/失焦）时暂停 5 秒轮询，恢复可见时重新立即加载。
    if (!tabActive) {
      return () => {
        active = false;
        controller.abort();
      };
    }
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [reloadTick, tabActive]);

  useEffect(() => {
    void loadConfigs();
  }, [reloadTick]);

  const count = (status: string) => agents.filter((agent) => agent.status === status).length;
  const offlineCount = count("offline");
  const roleOf = (agent: AgentItem) => normalizeAgentRole(agent.agentType);
  const roleCount = (role: string) => agents.filter((agent) => roleOf(agent) === role).length;

  // 合并 Agent 配置与实时状态为同一张表，以配置为主、补充仅有心跳的 Agent，避免遗漏。
  const mergedRows = useMemo<ManagedAgentRow[]>(() => {
    const liveByName = new Map(agents.map((agent) => [agent.name, agent]));
    const rows = configs.map<ManagedAgentRow>((config) => {
      const live = liveByName.get(config.name);
      return {
        name: config.name,
        displayName: config.displayName || config.name,
        role: normalizeAgentRole(config.agentType),
        promptSource: config.useRoleDefaultPrompt
          ? `角色默认（${normalizeAgentRole(config.agentType)}）`
          : "专属提示词",
        status: live?.status ?? "offline",
        currentIssueKey: live?.currentIssueKey ?? null,
        currentTask: live?.currentTask ?? null,
        workStartedAtUtc: live?.workStartedAtUtc ?? null,
        durationSeconds: live?.durationSeconds ?? 0,
        lastHeartbeatAtUtc: live?.lastHeartbeatAtUtc ?? "",
        configId: config.id,
        prompt: config.prompt ?? "",
        useRoleDefaultPrompt: config.useRoleDefaultPrompt,
      };
    });
    const configured = new Set(configs.map((config) => config.name));
    for (const agent of agents) {
      if (configured.has(agent.name)) continue;
      rows.push({
        name: agent.name,
        displayName: agent.displayName || agent.name,
        role: roleOf(agent),
        promptSource: agent.useRoleDefaultPrompt === false ? "专属提示词" : `角色默认（${roleOf(agent)}）`,
        status: agent.status,
        currentIssueKey: agent.currentIssueKey,
        currentTask: agent.currentTask,
        workStartedAtUtc: agent.workStartedAtUtc,
        durationSeconds: agent.durationSeconds,
        lastHeartbeatAtUtc: agent.lastHeartbeatAtUtc,
        configId: null,
        prompt: agent.prompt ?? "",
        useRoleDefaultPrompt: agent.useRoleDefaultPrompt ?? true,
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }, [agents, configs]);

  const filteredRows = roleFilter ? mergedRows.filter((row) => row.role === roleFilter) : mergedRows;
  const paged = paginate(filteredRows, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [roleFilter]);

  useEffect(() => {
    if (paged.page !== page) setPage(paged.page);
  }, [paged.page, page]);

  const openRoleEditor = () => {
    setRoleDraft(ALL_AGENT_PROJECT_ROLES.filter((role) => enabledRoles.includes(role)));
    setRoleEditorOpen((open) => !open);
  };

  const toggleRoleDraft = (role: string) => {
    setRoleDraft((draft) => (draft.includes(role) ? draft.filter((item) => item !== role) : [...draft, role]));
  };

  const saveRoleDraft = () => {
    if (roleDraft.length === 0) return;
    saveEnabledRoles(ALL_AGENT_PROJECT_ROLES.filter((role) => roleDraft.includes(role)));
    setRoleEditorOpen(false);
  };

  const changePageSize = (value: number) => {
    savePageSize(value);
    setPage(1);
  };

  const loadConfigs = async () => {
    try {
      const [configList, promptList] = await Promise.all([
        apiRequest<AgentConfigItem[]>("/agents/configs"),
        apiRequest<RolePromptItem[]>("/agents/role-prompts"),
      ]);
      setConfigs(configList ?? []);
      setRolePrompts(promptList ?? []);
      setConfigError("");
    } catch (configFailure) {
      setConfigError((configFailure as Error).message || "加载 Agent 配置失败");
    }
  };

  const openEditor = (config?: AgentConfigItem, mode: "edit" | "add" | "copy" = "edit") => {
    setEditorMode(mode);
    setEditorId(mode === "edit" ? (config?.id ?? null) : null);
    setDraftName(mode === "copy" && config ? `${config.name}-副本` : (config?.name ?? ""));
    setDraftDisplayName(config?.displayName ?? "");
    setDraftRole(config ? normalizeAgentRole(config.agentType) : ALL_AGENT_PROJECT_ROLES[2]);
    setDraftPrompt(config?.prompt ?? "");
    setDraftUseDefault(config?.useRoleDefaultPrompt ?? true);
    setDraftCopyFrom(mode === "copy" && config ? config.name : "");
    setConfigNotice("");
    setConfigError("");
    setEditorOpen(true);
  };

  const saveConfig = async () => {
    setSavingConfig(true);
    setConfigError("");
    setConfigNotice("");
    try {
      if (editorMode === "edit" && editorId !== null) {
        await apiRequest(`/agents/configs/${editorId}`, {
          method: "PUT",
          body: JSON.stringify({
            displayName: draftDisplayName.trim() || undefined,
            agentType: draftRole,
            prompt: draftUseDefault ? undefined : draftPrompt.trim() || undefined,
            useRoleDefaultPrompt: draftUseDefault,
          }),
        });
        setConfigNotice(`已更新 Agent「${draftName.trim()}」配置`);
      } else {
        await apiRequest("/agents/configs", {
          method: "POST",
          body: JSON.stringify({
            name: draftName.trim(),
            displayName: draftDisplayName.trim() || undefined,
            agentType: draftRole,
            prompt: draftUseDefault ? undefined : draftPrompt.trim() || undefined,
            copyFrom: draftCopyFrom || undefined,
          }),
        });
        setConfigNotice(
          editorMode === "copy"
            ? `已复制 Agent「${draftCopyFrom}」为「${draftName.trim()}」`
            : `已新增 Agent「${draftName.trim()}」`,
        );
      }
      setEditorOpen(false);
      await loadConfigs();
      setReloadTick((tick) => tick + 1);
    } catch (configFailure) {
      setConfigError((configFailure as Error).message || "保存 Agent 配置失败");
    } finally {
      setSavingConfig(false);
    }
  };

  const rolePromptOf = (role: string) => rolePrompts.find((item) => item.role === role)?.prompt ?? "";

  const openRolePromptEditor = (role: string) => {
    setRolePromptEditing(role);
    setRolePromptDraft(rolePromptOf(role));
    setConfigError("");
    setConfigNotice("");
  };

  const saveRolePrompt = async () => {
    const role = rolePromptEditing;
    if (!role) return;
    setSavingRolePrompt(role);
    setConfigError("");
    setConfigNotice("");
    try {
      await apiRequest("/agents/role-prompts", {
        method: "PUT",
        body: JSON.stringify({ role, prompt: rolePromptDraft }),
      });
      setConfigNotice(`已保存「${role}」默认提示词，未配置专属提示词的 Agent 将自动继承`);
      setRolePromptEditing(null);
      await loadConfigs();
    } catch (configFailure) {
      setConfigError((configFailure as Error).message || "保存角色默认提示词失败");
    } finally {
      setSavingRolePrompt("");
    }
  };

  const purgeOffline = async () => {
    if (
      !(await confirm({
        message: `确定清理 ${offlineCount} 个离线 Agent（心跳超时）？将删除这些 Agent 及其心跳记录，指令记录保留，操作不可恢复。`,
        danger: true,
        confirmLabel: "确认清理",
      }))
    )
      return;
    setPurging(true);
    setPurgeNotice("");
    setPurgeError("");
    try {
      const result = await apiRequest<{ removed: number; agentNames: string[] }>("/agents/purge-offline", {
        method: "POST",
      });
      setPurgeNotice(
        result.removed > 0
          ? `已清理 ${result.removed} 个离线 Agent：${result.agentNames.join("、")}`
          : "没有可清理的离线 Agent。",
      );
      setReloadTick((tick) => tick + 1);
    } catch (purgeFailure) {
      setPurgeError((purgeFailure as Error).message || "清理离线 Agent 失败，请稍后重试");
    } finally {
      setPurging(false);
    }
  };

  return (
    <section
      className="panel nav-settings-panel agent-management"
      id="settings-agent-management"
      aria-label="Agent 状态"
    >
      <div className="api-performance-heading">
        <div>
          <h2>Agent 状态</h2>
          <p className="muted">查看各 Agent 在线状态、当前处理工单/任务、实时处理时长与最后心跳，每 5 秒自动刷新。</p>
        </div>
        <div className="api-log-actions">
          <button type="button" className="button small" onClick={() => openEditor()}>
            新增 Agent
          </button>
          <button
            type="button"
            className="button ghost small"
            disabled={loading}
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            刷新状态
          </button>
          {isPlatformAdmin ? (
            <button
              type="button"
              className="button danger small agent-mgmt-purge"
              disabled={loading || purging || offlineCount === 0}
              title={offlineCount === 0 ? "当前没有离线 Agent" : "删除心跳超时的离线 Agent"}
              onClick={() => void purgeOffline()}
            >
              {purging ? "清理中…" : "清理离线 Agent"}
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {purgeNotice ? (
        <p className="form-success" role="status">
          {purgeNotice}
        </p>
      ) : null}
      {purgeError ? (
        <p className="form-error" role="alert">
          {purgeError}
        </p>
      ) : null}
      {configNotice ? (
        <p className="form-success" role="status">
          {configNotice}
        </p>
      ) : null}
      {configError ? (
        <p className="form-error" role="alert">
          {configError}
        </p>
      ) : null}

      <div className="agent-mgmt-summary" role="group" aria-label="Agent 状态汇总">
        <span className="agent-mgmt-chip">
          Agent 总数 <b>{agents.length}</b>
        </span>
        <span className="agent-mgmt-chip agent-mgmt-chip-working">
          工作中 <b>{count("working")}</b>
        </span>
        <span className="agent-mgmt-chip agent-mgmt-chip-idle">
          空闲 <b>{count("idle")}</b>
        </span>
        <span className="agent-mgmt-chip agent-mgmt-chip-offline">
          离线 / 已停止 <b>{offlineCount + count("stopped")}</b>
        </span>
      </div>

      <div className="agent-mgmt-roles" role="group" aria-label="按项目角色统计">
        <span className="agent-mgmt-roles-title">项目角色</span>
        <button
          type="button"
          className={`agent-mgmt-chip agent-mgmt-role-chip${roleFilter === "" ? " active" : ""}`}
          aria-pressed={roleFilter === ""}
          onClick={() => setRoleFilter("")}
        >
          全部 <b>{agents.length}</b>
        </button>
        {enabledRoles.map((role) => (
          <button
            key={role}
            type="button"
            className={`agent-mgmt-chip agent-mgmt-role-chip${roleFilter === role ? " active" : ""}`}
            aria-pressed={roleFilter === role}
            onClick={() => setRoleFilter(roleFilter === role ? "" : role)}
          >
            {role} <b>{roleCount(role)}</b>
          </button>
        ))}
        <button type="button" className="button ghost small agent-mgmt-roles-config" onClick={openRoleEditor}>
          {roleEditorOpen ? "收起配置" : "配置项目角色"}
        </button>
      </div>

      {roleEditorOpen ? (
        <div className="agent-mgmt-role-editor" role="group" aria-label="配置项目角色">
          <p className="muted tiny">
            勾选要在「项目角色」中启用的角色（全局共享，保存后同步到数据库界面配置 agent-roles）。
          </p>
          <div className="agent-mgmt-role-options">
            {ALL_AGENT_PROJECT_ROLES.map((role) => (
              <label key={role} className="agent-mgmt-role-option">
                <input type="checkbox" checked={roleDraft.includes(role)} onChange={() => toggleRoleDraft(role)} />
                {role}
              </label>
            ))}
          </div>
          <div className="agent-mgmt-role-actions">
            <button type="button" className="button small" disabled={roleDraft.length === 0} onClick={saveRoleDraft}>
              保存角色
            </button>
            <button type="button" className="button ghost small" onClick={() => setRoleEditorOpen(false)}>
              取消
            </button>
            {roleDraft.length === 0 ? <span className="muted tiny">至少保留一个项目角色</span> : null}
          </div>
        </div>
      ) : null}

      <div className="api-performance-table-section">
        <div className="api-performance-table-heading">
          <h3>Agent 管理</h3>
          <span className="muted tiny">
            共 {filteredRows.length} 个 Agent{roleFilter ? `（项目角色：${roleFilter}）` : ""}；配置与实时状态合并展示
          </span>
        </div>
        {loading && mergedRows.length === 0 ? (
          <p className="muted api-performance-loading">正在加载 Agent 状态…</p>
        ) : null}
        {!loading && mergedRows.length === 0 ? (
          <p className="empty-state">暂无 Agent 状态数据。</p>
        ) : !loading && filteredRows.length === 0 ? (
          <p className="empty-state">当前项目角色下暂无 Agent。</p>
        ) : (
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Agent 管理列表">
              <thead>
                <tr>
                  <th>显示名称</th>
                  <th>Agent</th>
                  <th>项目角色</th>
                  <th>提示词来源</th>
                  <th>状态</th>
                  <th>当前工单</th>
                  <th>当前任务</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((row) => {
                  const startedMs = parseServerDate(row.workStartedAtUtc)?.getTime() ?? Number.NaN;
                  const liveSeconds =
                    row.status === "working" && Number.isFinite(startedMs)
                      ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
                      : row.durationSeconds;
                  const config = configs.find((item) => item.name === row.name);
                  return (
                    <tr key={row.name} data-testid={`agent-row-${row.name}`} className="agent-mgmt-row">
                      <td>
                        <strong>{row.displayName}</strong>
                      </td>
                      <td>{row.name}</td>
                      <td>
                        <span className={`agent-role-tag agent-role-${row.role}`}>{row.role}</span>
                      </td>
                      <td className="muted tiny">
                        {row.promptSource}
                        {row.lastHeartbeatAtUtc ? ` · 心跳 ${formatListTime(row.lastHeartbeatAtUtc)}` : ""}
                        {row.status === "working" ? ` · ${formatDuration(liveSeconds)}` : ""}
                      </td>
                      <td>
                        <span className={`agent-status agent-status-${row.status}`}>
                          {AGENT_STATUS_LABEL[row.status] ?? row.status}
                        </span>
                      </td>
                      <td>
                        {row.currentIssueKey ? (
                          <Link className="agent-mgmt-issue-link" to={`/issues/${row.currentIssueKey}`}>
                            {row.currentIssueKey}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td title={formatClock(row.workStartedAtUtc)}>{row.currentTask || "—"}</td>
                      <td>
                        <div className="agent-mgmt-actions">
                          <button
                            type="button"
                            className="button ghost small"
                            onClick={() => openEditor(config, config ? "edit" : "add")}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="button ghost small"
                            onClick={() => openEditor(config, "copy")}
                          >
                            复制新增
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filteredRows.length > 0 ? (
          <div className="api-performance-pagination">
            <span>
              第 {paged.page} / {paged.totalPages} 页
            </span>
            <label>
              每页
              <select
                aria-label="每页 Agent 数"
                value={pageSize}
                onChange={(event) => changePageSize(Number(event.target.value))}
              >
                {AGENT_PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button ghost small"
              disabled={paged.page <= 1}
              onClick={() => setPage(Math.max(1, paged.page - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={paged.page >= paged.totalPages}
              onClick={() => setPage(paged.page + 1)}
            >
              下一页
            </button>
          </div>
        ) : null}
      </div>

      <div className="api-performance-table-section" role="group" aria-label="角色默认提示词">
        <div className="api-performance-table-heading">
          <h3>默认角色提示词</h3>
          <span className="muted tiny">
            默认项目角色全部列出；默认提示词由初始化 SQL 脚本预置，点击「编辑」在弹出框中修改
          </span>
        </div>
        {ALL_AGENT_PROJECT_ROLES.map((role) => (
          <div className="agent-mgmt-toolbar agent-mgmt-role-prompt-row" key={role}>
            <strong className="agent-role-tag">{role}</strong>
            <p className="agent-mgmt-role-prompt-preview muted tiny" title={rolePromptOf(role)}>
              {rolePromptOf(role) || "（未配置默认提示词）"}
            </p>
            <button
              type="button"
              className="button small"
              aria-label={`编辑默认提示词（${role}）`}
              onClick={() => openRolePromptEditor(role)}
            >
              编辑
            </button>
          </div>
        ))}
      </div>

      {rolePromptEditing ? (
        <div className="modal-overlay" role="presentation" onClick={() => setRolePromptEditing(null)}>
          <div
            className="modal-card agent-mgmt-role-prompt-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`编辑默认提示词（${rolePromptEditing}）`}
            onClick={(event) => event.stopPropagation()}
          >
            <h3>编辑默认提示词</h3>
            <label className="agent-mgmt-field">
              项目角色
              <input value={rolePromptEditing} readOnly />
            </label>
            <label className="agent-mgmt-field agent-mgmt-message-field">
              默认提示词
              <textarea
                rows={6}
                aria-label={`默认提示词（${rolePromptEditing}）`}
                value={rolePromptDraft}
                onChange={(event) => setRolePromptDraft(event.target.value)}
              />
            </label>
            <div className="agent-mgmt-actions">
              <button
                type="button"
                className="button small"
                disabled={savingRolePrompt === rolePromptEditing}
                onClick={() => void saveRolePrompt()}
              >
                保存角色提示词
              </button>
              <button type="button" className="button ghost small" onClick={() => setRolePromptEditing(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editorOpen ? (
        <div className="modal-overlay" role="presentation" onClick={() => setEditorOpen(false)}>
          <div
            className="modal-card agent-mgmt-editor-modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              editorMode === "copy"
                ? "复制新增 Agent 配置"
                : editorMode === "add"
                  ? "新增 Agent 配置"
                  : "编辑 Agent 配置"
            }
            onClick={(event) => event.stopPropagation()}
          >
            <h3>
              {editorMode === "copy" ? "复制新增 Agent" : editorMode === "add" ? "新增 Agent" : "编辑 Agent 配置"}
            </h3>
            <label className="agent-mgmt-field">
              Agent 名称
              <input
                value={draftName}
                disabled={editorMode === "edit"}
                maxLength={120}
                onChange={(event) => setDraftName(event.target.value)}
              />
            </label>
            <label className="agent-mgmt-field">
              显示名称
              <input
                value={draftDisplayName}
                maxLength={120}
                onChange={(event) => setDraftDisplayName(event.target.value)}
              />
            </label>
            <label className="agent-mgmt-field">
              项目角色
              <select value={draftRole} onChange={(event) => setDraftRole(event.target.value)}>
                {ALL_AGENT_PROJECT_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            {editorMode !== "edit" ? (
              <label className="agent-mgmt-field">
                复制来源
                <select value={draftCopyFrom} onChange={(event) => setDraftCopyFrom(event.target.value)}>
                  <option value="">不复制</option>
                  {configs.map((config) => (
                    <option key={config.id} value={config.name}>
                      {config.displayName || config.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="agent-mgmt-field agent-mgmt-message-field">
              专属提示词
              <textarea
                rows={4}
                value={draftPrompt}
                disabled={draftUseDefault}
                onChange={(event) => setDraftPrompt(event.target.value)}
              />
            </label>
            <label className="agent-mgmt-role-option">
              <input
                type="checkbox"
                checked={draftUseDefault}
                onChange={(event) => setDraftUseDefault(event.target.checked)}
              />
              继承角色默认提示词
            </label>
            <div className="agent-mgmt-actions">
              <button
                type="button"
                className="button small"
                disabled={savingConfig || (editorMode !== "edit" && !draftName.trim())}
                onClick={() => void saveConfig()}
              >
                保存配置
              </button>
              <button type="button" className="button ghost small" onClick={() => setEditorOpen(false)}>
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
