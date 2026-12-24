import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/format";

const STORAGE_KEY = "jl:service-management";

type LogLevel = "INFO" | "WARN" | "ERROR";

type ServiceLog = {
  at: string;
  level: LogLevel;
  message: string;
};

export type ManagedService = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  startArgs: string;
  schedule: string;
  isTest?: boolean;
  logs: ServiceLog[];
};

const DEFAULT_SERVICES: ManagedService[] = [
  {
    id: "agent-pilot",
    name: "Agent Pilot API",
    description: "Agent Pilot 主服务（systemd: jira.service）",
    enabled: true,
    startArgs: "--port 8082 --env production",
    schedule: "*/5 * * * *",
    logs: [
      { at: "2026-12-24T08:00:00Z", level: "INFO", message: "服务已启动，监听 8082 端口" }
    ]
  },
  {
    id: "sso",
    name: "SSO 认证服务",
    description: "统一身份认证服务",
    enabled: true,
    startArgs: "--port 8083",
    schedule: "0 * * * *",
    logs: [
      { at: "2026-12-24T08:00:00Z", level: "INFO", message: "服务已启动，监听 8083 端口" }
    ]
  },
  {
    id: "sample-test",
    name: "测试服务",
    description: "用于验证启动参数与日志的测试服务",
    enabled: false,
    startArgs: "--port 9099 --mode test",
    schedule: "手动",
    isTest: true,
    logs: [
      { at: "2026-12-24T08:00:00Z", level: "INFO", message: "测试服务已创建，当前处于停止状态" }
    ]
  }
];

function loadServices(): ManagedService[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SERVICES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed as ManagedService[];
  } catch {
    // 本地存储损坏时回退到默认服务列表。
  }
  return DEFAULT_SERVICES;
}

function appendLog(service: ManagedService, level: LogLevel, message: string): ManagedService {
  return {
    ...service,
    logs: [...service.logs, { at: new Date().toISOString(), level, message }].slice(-100)
  };
}

/** AP-161：全局设置「服务管理」菜单，支持服务开关、启动参数、运行日志与新增测试服务。 */
export default function ServiceManagementSettings() {
  const [services, setServices] = useState<ManagedService[]>(loadServices);
  const [selectedId, setSelectedId] = useState<string>("agent-pilot");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newArgs, setNewArgs] = useState("--port 9100 --mode test");
  const [newSchedule, setNewSchedule] = useState("手动");

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(services));
    } catch {
      // 忽略隐私模式下 localStorage 写入失败。
    }
  }, [services]);

  const selected = services.find((service) => service.id === selectedId) ?? services[0];

  const updateService = (id: string, updater: (service: ManagedService) => ManagedService) => {
    setServices((current) => current.map((service) => (service.id === id ? updater(service) : service)));
  };

  const toggleService = (service: ManagedService) => {
    const enabled = !service.enabled;
    updateService(service.id, (item) =>
      appendLog({ ...item, enabled }, "INFO", enabled ? `服务已启动，启动参数：${item.startArgs || "（无）"}` : "服务已停止")
    );
    setNotice(`${service.name} 已${enabled ? "启动" : "停止"}`);
  };

  const saveArgs = (service: ManagedService, args: string) => {
    updateService(service.id, (item) =>
      appendLog({ ...item, startArgs: args }, "INFO", `启动参数已保存：${args || "（无）"}`)
    );
    setNotice(`${service.name} 启动参数已保存`);
  };

  const saveSchedule = (service: ManagedService, schedule: string) => {
    updateService(service.id, (item) =>
      appendLog({ ...item, schedule }, "INFO", `定时表达式已保存：${schedule || "手动"}`)
    );
    setNotice(`${service.name} 定时表达式已保存`);
  };

  const runNow = (service: ManagedService) => {
    updateService(service.id, (item) =>
      appendLog(item, "INFO", `手动触发定时任务运行（启动参数：${item.startArgs || "（无）"}）`)
    );
    setNotice(`已触发 ${service.name} 运行`);
  };

  const addTestService = () => {
    const name = newName.trim();
    if (!name) {
      setNotice("请输入测试服务名称");
      return;
    }
    const id = `test-${Date.now()}`;
    const created: ManagedService = {
      id,
      name,
      description: "用户添加的测试服务",
      enabled: false,
      startArgs: newArgs.trim(),
      schedule: newSchedule.trim() || "手动",
      isTest: true,
      logs: [{ at: new Date().toISOString(), level: "INFO", message: `测试服务「${name}」已添加` }]
    };
    setServices((current) => [...current, created]);
    setSelectedId(id);
    setNewName("");
    setNewArgs("--port 9100 --mode test");
    setNewSchedule("手动");
    setAdding(false);
    setNotice(`测试服务「${name}」已添加`);
  };

  const clearLogs = (service: ManagedService) => {
    updateService(service.id, (item) => ({ ...item, logs: [] }));
    setNotice(`已清空 ${service.name} 日志`);
  };

  return (
    <section className="panel nav-settings-panel" id="settings-services" aria-label="服务管理">
      <div className="nav-settings-toolbar">
        <div>
          <h2>服务管理</h2>
          <p className="muted">管理定时任务开关、定时表达式、启动参数与运行日志，可添加测试服务用于调试。</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="button primary small" onClick={() => setAdding((value) => !value)}>
            {adding ? "取消添加" : "添加测试服务"}
          </button>
        </div>
      </div>

      {notice ? <p className="form-success" role="status">{notice}</p> : null}

      {adding ? (
        <div className="service-add-form" aria-label="添加测试服务表单">
          <label className="field">
            <span>服务名称</span>
            <input
              aria-label="测试服务名称"
              placeholder="例如：本地调试服务"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>启动参数</span>
            <input
              aria-label="测试服务启动参数"
              value={newArgs}
              onChange={(event) => setNewArgs(event.target.value)}
            />
          </label>
          <label className="field">
            <span>定时表达式</span>
            <input
              aria-label="测试服务定时表达式"
              value={newSchedule}
              onChange={(event) => setNewSchedule(event.target.value)}
            />
          </label>
          <button type="button" className="button primary small" onClick={addTestService}>确认添加</button>
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="all-issues-table" aria-label="服务管理列表">
          <thead>
            <tr>
              <th>服务</th>
              <th>开关</th>
              <th>启动参数</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {services.map((service) => (
              <tr key={service.id}>
                <td>
                  <strong>{service.name}</strong>
                  {service.isTest ? <span className="service-badge">测试服务</span> : null}
                  <p className="muted">{service.description}</p>
                </td>
                <td>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      aria-label={`${service.name} 开关`}
                      checked={service.enabled}
                      onChange={() => toggleService(service)}
                    />
                    <span>{service.enabled ? "运行中" : "已停止"}</span>
                  </label>
                </td>
                <td>
                  <ServiceArgsCell service={service} onSave={saveArgs} onSaveSchedule={saveSchedule} onRunNow={runNow} />
                </td>
                <td>
                  <div className="heading-actions">
                    <button
                      type="button"
                      className="button ghost small"
                      aria-label={`查看 ${service.name} 日志`}
                      onClick={() => setSelectedId(service.id)}
                    >
                      查看日志
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? (
        <div className="service-logs" role="region" aria-label={`${selected.name} 日志`}>
          <div className="nav-settings-toolbar">
            <h3>{selected.name} 日志</h3>
            <div className="heading-actions">
              <button type="button" className="button ghost small" onClick={() => clearLogs(selected)}>清空日志</button>
            </div>
          </div>
          {selected.logs.length === 0 ? <p className="muted">暂无日志记录</p> : (
            <ul className="service-log-list">
              {selected.logs.map((entry, index) => (
                <li className="service-log-line" key={`${entry.at}-${index}`}>
                  <span className="service-log-time">{formatDateTime(entry.at)}</span>{" "}
                  <span className="service-log-level">{entry.level}</span>{" "}
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ServiceArgsCell({ service, onSave, onSaveSchedule, onRunNow }: {
  service: ManagedService;
  onSave: (service: ManagedService, args: string) => void;
  onSaveSchedule: (service: ManagedService, schedule: string) => void;
  onRunNow: (service: ManagedService) => void;
}) {
  const [draft, setDraft] = useState(service.startArgs);
  const [scheduleDraft, setScheduleDraft] = useState(service.schedule);
  useEffect(() => setDraft(service.startArgs), [service.startArgs]);
  useEffect(() => setScheduleDraft(service.schedule), [service.schedule]);
  const dirty = draft !== service.startArgs;
  const scheduleDirty = scheduleDraft !== service.schedule;
  return (
    <div className="service-args-cell">
      <div className="service-args-row">
        <input
          aria-label={`${service.name} 启动参数`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {dirty ? (
          <button
            type="button"
            className="button primary small"
            aria-label={`保存 ${service.name} 启动参数`}
            onClick={() => onSave(service, draft)}
          >
            保存参数
          </button>
        ) : null}
      </div>
      <div className="service-args-row">
        <input
          aria-label={`${service.name} 定时表达式`}
          placeholder="cron 或 手动"
          value={scheduleDraft}
          onChange={(event) => setScheduleDraft(event.target.value)}
        />
        {scheduleDirty ? (
          <button
            type="button"
            className="button primary small"
            aria-label={`保存 ${service.name} 定时表达式`}
            onClick={() => onSaveSchedule(service, scheduleDraft)}
          >
            保存定时
          </button>
        ) : null}
        <button
          type="button"
          className="button ghost small"
          aria-label={`立即运行 ${service.name}`}
          onClick={() => onRunNow(service)}
        >
          立即运行
        </button>
      </div>
    </div>
  );
}
