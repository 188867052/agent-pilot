/**
 * AP-176 自动 UI 端到端测试：系统变量表（SystemVariables 单表 key/value）。
 *
 * 运行：node e2e/system-variables.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 读取 /api/system-variables 原始值 → 打开 /settings 系统设置 →
 * 改「状态统计自动刷新间隔」→ 断言 PUT /api/system-variables/stats.refreshSeconds 落库 →
 * 刷新页面确认输入框仍为新值（服务端持久化，不再依赖浏览器 localStorage）→
 * 改回原始值并复核 → 截图存 artifacts/ui-evidence/AP-176/。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const BASE = (process.env.E2E_BASE ?? "http://agentpilot.ink").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "http://agentpilot.ink:8083").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-176");

const CHROME_CANDIDATES = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const chromePath = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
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
  const res = await fetch(url);
  assert(res.ok, `${url} 返回 ${res.status}`);
  return res.json();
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
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg);
        this.pending.delete(msg.id);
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
    const id = (this.id += 1);
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`${method} 超时（20s）`));
      }, 20000);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) rejectSend(new Error(`${method}: ${JSON.stringify(msg.error)}`));
        else resolveSend(msg);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(`页面脚本异常：${JSON.stringify(res.result.exceptionDetails)}`);
    return res.result?.result?.value;
  }
  async waitFor(expression, label, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {
        // 页面切换中，继续等待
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

/** 从系统变量表读取指定 key 的值。 */
async function readVariable(cdp, key) {
  const rows = await cdp.eval(`(async () => {
    const res = await fetch('/api/system-variables', { headers: { Authorization: 'Bearer ' + localStorage.getItem('jl_token') } });
    return res.ok ? await res.json() : null;
  })()`);
  assert(Array.isArray(rows), "GET /api/system-variables 未返回数组");
  return rows.find((row) => row.key === key)?.value ?? null;
}

async function waitVariable(cdp, key, expected, label) {
  const deadline = Date.now() + 12000;
  let last = null;
  while (Date.now() < deadline) {
    last = await readVariable(cdp, key);
    if (last === expected) return last;
    await sleep(300);
  }
  throw new Error(`等待系统变量 ${key} = ${expected} 超时，当前 ${last}（${label}）`);
}

const nativeSet = `(el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}`;

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap176-${Date.now()}-${port}`);
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1440,900",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  let originalRefresh = null;
  let originalMax = null;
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
        state: "e2e-ap-176",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-176&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    originalRefresh = await readVariable(cdp, "stats.refreshSeconds");
    originalMax = await readVariable(cdp, "recent.maxItems");
    assert(originalRefresh !== null && originalMax !== null, "系统变量表缺少 stats.refreshSeconds / recent.maxItems");
    record("系统变量表已就绪", `stats.refreshSeconds=${originalRefresh}，recent.maxItems=${originalMax}`);

    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("!!document.querySelector('#stats-refresh-seconds')", "系统设置输入框");
    await sleep(600);
    const initial = await cdp.eval(`(() => ({
      refresh: document.querySelector('#stats-refresh-seconds').value,
      max: document.querySelector('#recent-issues-limit').value,
      section: document.querySelector('#settings-system')?.innerText ?? ''
    }))()`);
    assert(
      initial.refresh === originalRefresh,
      `输入框刷新间隔 ${initial.refresh} 与系统变量表 ${originalRefresh} 不一致`,
    );
    assert(initial.max === originalMax, `输入框最近访问条数 ${initial.max} 与系统变量表 ${originalMax} 不一致`);
    assert(initial.section.includes("系统设置"), "缺少「系统设置」区块");
    record("系统设置回显系统变量表", `刷新间隔 ${initial.refresh} 秒 / 最近访问 ${initial.max} 条与后端一致`);

    // 修改刷新间隔 → 自动 PUT 系统变量表
    const nextRefresh = originalRefresh === "4" ? "6" : "4";
    await cdp.eval(
      `(() => { (${nativeSet})(document.querySelector('#stats-refresh-seconds'), '${nextRefresh}'); return true; })()`,
    );
    await waitVariable(cdp, "stats.refreshSeconds", nextRefresh, "修改刷新间隔");
    record("修改后写入系统变量表", `stats.refreshSeconds → ${nextRefresh}`);

    // 刷新页面：值来自服务端系统变量表而非浏览器 localStorage
    await cdp.eval(`(() => { localStorage.removeItem('jl:system-variables'); return true; })()`);
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("!!document.querySelector('#stats-refresh-seconds')", "刷新后系统设置输入框");
    await cdp.waitFor(
      `document.querySelector('#stats-refresh-seconds').value === '${nextRefresh}'`,
      "刷新后输入框回显新值",
    );
    record(
      "刷新页面后仍为新值",
      `清掉本地缓存 jl:system-variables 并刷新，输入框仍回显 ${nextRefresh}，说明值来自后端系统变量表`,
    );

    const shot = await cdp.screenshot("system-variables.png");
    record("AP-176 截图", `系统设置读取系统变量表截图 ${shot}`);

    // 还原原始值
    await cdp.eval(
      `(() => { (${nativeSet})(document.querySelector('#stats-refresh-seconds'), '${originalRefresh}'); return true; })()`,
    );
    await waitVariable(cdp, "stats.refreshSeconds", originalRefresh, "还原刷新间隔");
    record("还原原始值", `stats.refreshSeconds 恢复为 ${originalRefresh}`);

    console.log(`\nAP-176 自动 UI 测试通过（${results.length} 项）`);
  } finally {
    if (originalRefresh !== null) {
      try {
        await apiPut(cdp, "stats.refreshSeconds", originalRefresh);
      } catch {
        // 忽略还原异常
      }
    }
    try {
      cdp?.close();
    } catch {
      // 忽略关闭异常
    }
    chrome.kill("SIGKILL");
  }
}

async function apiPut(cdp, key, value) {
  if (!cdp) return;
  await cdp.eval(`(async () => {
    await fetch('/api/system-variables/${key}', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('jl_token') },
      body: JSON.stringify({ value: ${JSON.stringify(value)} })
    });
    return true;
  })()`);
}

main().catch((error) => {
  console.error(`[FAIL] ${error.message}`);
  process.exitCode = 1;
});
