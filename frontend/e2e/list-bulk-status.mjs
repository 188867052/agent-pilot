/**
 * AP-156 自动 UI 端到端测试：项目问题列表勾选多条 issue 并批量更新状态。
 * 运行：node e2e/list-bulk-status.mjs
 * 可通过 E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME 覆盖配置。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const BASE = (process.env.E2E_BASE ?? "http://122.51.32.81:8082").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "http://122.51.32.81:8083").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-156");
const chromePath = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium"
].filter(Boolean).find((candidate) => existsSync(candidate));
if (!chromePath) throw new Error("未找到 Chrome，请设置 E2E_CHROME");

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const results = [];
const record = (name, detail) => {
  results.push({ name, detail });
  console.log(`[PASS] ${name}: ${detail}`);
};
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function jsonGet(url) {
  const response = await fetch(url);
  assert(response.ok, `${url} 返回 ${response.status}`);
  return response.json();
}
async function waitForCdp(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      await jsonGet(`http://127.0.0.1:${port}/json/version`);
      return;
    } catch {
      await sleep(250);
    }
  }
  throw new Error("Chrome CDP 端口未就绪");
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        this.pending.get(message.id)(message);
        this.pending.delete(message.id);
      }
    });
  }
  static async connect(port) {
    const targets = await jsonGet(`http://127.0.0.1:${port}/json`);
    const page = targets.find((target) => target.type === "page");
    assert(page, "未找到 Chrome page target");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ready, reject) => {
      ws.addEventListener("open", ready, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`${method} 超时（20s）`));
      }, 20000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) rejectSend(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else resolveSend(message);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const response = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (response.result?.exceptionDetails) {
      throw new Error(`页面脚本异常：${JSON.stringify(response.result.exceptionDetails)}`);
    }
    return response.result?.result?.value;
  }
  async waitFor(expression, label, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {
        // 页面切换中，继续等待。
      }
      await sleep(250);
    }
    throw new Error(`等待超时：${label}`);
  }
  async navigate(url) {
    await this.send("Page.navigate", { url });
    await sleep(600);
  }
  async screenshot(name) {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(EVIDENCE_DIR, name);
    writeFileSync(path, Buffer.from(shot.result.data, "base64"));
    return path;
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap156-${Date.now()}-${port}`);
  const chrome = spawn(chromePath, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--window-size=1440,900", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`, "about:blank"
  ], { stdio: "ignore" });
  let cdp;
  const created = [];

  try {
    await waitForCdp(port);
    cdp = await Cdp.connect(port);
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "jira",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap-156",
        next: "/p/AP/list"
      })
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    assert(ticket, "SSO 登录未返回 ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-156&next=/p/AP/list`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    const project = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const response = await fetch('/api/projects/AP', { headers: { Authorization: 'Bearer ' + token } });
      if (!response.ok) throw new Error('project api ' + response.status);
      return response.json();
    })()`);
    const source = project.columns.find((column) => column.category === "Todo");
    const target = project.columns.find((column) => column.category === "InProgress");
    assert(source && target, "AP 项目缺少 To Do 或 In Progress 状态");
    const prefix = `AP156_E2E_${Date.now()}`;
    for (const suffix of ["A", "B"]) {
      const issue = await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        const response = await fetch('/api/projects/AP/issues', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '${prefix}_' + '${suffix}', columnId: ${source.id}, autoExecute: false })
        });
        if (!response.ok) throw new Error('create issue ' + response.status);
        return response.json();
      })()`);
      created.push(issue);
    }
    assert(created.length === 2, "临时问题创建失败");

    await cdp.navigate(`${BASE}/p/AP/list?search=${encodeURIComponent(prefix)}`);
    await cdp.waitFor(`document.querySelectorAll('.issue-table tbody tr').length === 2
      && document.querySelector('.issue-table tbody')?.textContent.includes('${prefix}')`, "临时问题列表渲染");
    await cdp.waitFor("!document.querySelector('input[aria-label=\"选择本页全部问题\"]')?.disabled", "批量选择可用");
    await cdp.eval("document.querySelector('input[aria-label=\"选择本页全部问题\"]').click()");
    await cdp.waitFor(`document.querySelector('.bulk-status-bar')?.textContent.includes('已选 2 项')
      && [...document.querySelectorAll('.issue-table tbody input[type="checkbox"]')].every((input) => input.checked)`, "选中本页两项");
    await cdp.eval(`(() => {
      const select = document.querySelector('select[aria-label="批量目标状态"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '${target.id}');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await cdp.waitFor(`document.querySelector('select[aria-label="批量目标状态"]')?.value === '${target.id}'
      && !document.querySelector('.bulk-status-bar button.primary')?.disabled`, "选择目标状态");
    const selectedShot = await cdp.screenshot("list-bulk-status-selected.png");
    record("列表复选框与全选", `两条临时问题均通过左侧复选框选中，目标状态为 ${target.name}，截图 ${selectedShot}`);

    await cdp.eval("[...document.querySelectorAll('.bulk-status-bar button')].find((button) => button.textContent.trim() === '批量更新状态').click()");
    await cdp.waitFor("document.querySelector('.form-success[role=\"status\"]')?.textContent.includes('已批量更新 2 个问题的状态')", "批量更新完成");
    const updated = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const keys = ${JSON.stringify(created.map((issue) => issue.key))};
      const result = [];
      for (const key of keys) {
        const response = await fetch('/api/issues/key/' + key, { headers: { Authorization: 'Bearer ' + token } });
        if (!response.ok) throw new Error('issue api ' + response.status);
        const issue = await response.json();
        result.push({ key: issue.key, columnId: issue.column.id, columnName: issue.column.name });
      }
      return result;
    })()`);
    assert(updated.every((issue) => issue.columnId === target.id), `后端状态未批量更新：${JSON.stringify(updated)}`);
    await cdp.waitFor(`[...document.querySelectorAll('.issue-table tbody tr')].length === 2
      && [...document.querySelectorAll('.issue-table tbody tr')].every((row) => row.textContent.includes('${target.name}'))
      && !document.querySelector('.bulk-status-bar')`, "列表状态刷新并清空选择");
    const updatedShot = await cdp.screenshot("list-bulk-status-updated.png");
    record("批量更新状态", `${updated.map((issue) => `${issue.key}=${issue.columnName}`).join("，")}；后端与列表一致，选择已清空，截图 ${updatedShot}`);

    console.log(`\nAP-156 自动 UI 测试通过（${results.length} 项）`);
  } finally {
    if (cdp && created.length > 0) {
      try {
        const cleanup = await cdp.eval(`(async () => {
          const token = localStorage.getItem('jl_token');
          const statuses = [];
          for (const id of ${JSON.stringify(created.map((issue) => issue.id))}) {
            const response = await fetch('/api/issues/' + id, {
              method: 'DELETE',
              headers: { Authorization: 'Bearer ' + token }
            });
            statuses.push(response.status);
          }
          return statuses;
        })()`);
        assert(cleanup.every((status) => status === 204), `临时问题清理失败：${JSON.stringify(cleanup)}`);
        console.log(`[PASS] 临时数据清理: ${created.map((issue) => issue.key).join(", ")}`);
      } catch (error) {
        console.error(`[FAIL] 临时数据清理: ${error.message}`);
        process.exitCode = 1;
      }
    }
    try {
      cdp?.close();
    } catch {
      // 忽略关闭异常。
    }
    chrome.kill("SIGKILL");
    await sleep(300);
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((error) => {
  console.error(`[FAIL] ${error.message}`);
  process.exitCode = 1;
});
