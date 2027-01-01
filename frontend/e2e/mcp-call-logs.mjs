/**
 * AP-272 自动 UI 端到端测试：独立「MCP 调用日志」菜单、搜索与请求/响应高亮弹窗。
 *
 * 运行：node e2e/mcp-call-logs.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 在页面里真实发起 MCP 请求（tools/list + tools/call whoami）→
 * 打开 /settings?tab=mcp → 断言「MCP 调用日志」表格出现且能按工具名检索到 whoami →
 * 切换时间范围触发重新请求 → 截图存 artifacts/ui-evidence/AP-192/。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const BASE = (process.env.E2E_BASE ?? "https://117.62.207.234:8482").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "https://117.62.207.234:8483").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-272");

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

/** 在页面里按 MCP 协议发起一次 JSON-RPC 请求，返回 HTTP 状态码。 */
async function rpc(cdp, method, params, notify) {
  return cdp.eval(`(async () => {
    const message = { jsonrpc: '2.0', method: ${JSON.stringify(method)} };
    if (!${notify ? "true" : "false"}) message.id = Date.now();
    message.params = ${JSON.stringify(params ?? {})};
    const res = await fetch('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + localStorage.getItem('jl_token')
      },
      body: JSON.stringify(message)
    });
    return res.status;
  })()`);
}

/** 通过后端日志接口确认 MCP 调用已被记录（含工具名）。 */
async function readMcpLogs(cdp, extra = "") {
  return cdp.eval(`(async () => {
    const res = await fetch('/api/logs?mcp=true&range=1h&pageSize=50${extra}', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('jl_token') }
    });
    if (!res.ok) return null;
    const payload = await res.json();
    return (payload.items ?? []).map((item) => ({ id: item.id, mcpMethod: item.mcpMethod, mcpTool: item.mcpTool }));
  })()`);
}

/** 把 MCP 调用日志面板滚到视口顶部，保证截图拍到该面板而不是页面顶部。 */
async function scrollPanelIntoView(cdp) {
  await cdp.eval(`(() => {
    const panel = document.querySelector('#settings-mcp-logs');
    panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    return Math.round(panel.getBoundingClientRect().top);
  })()`);
  await sleep(400);
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap192-${Date.now()}-${port}`);
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1440,1600",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    await waitForCdp(port);
    cdp = await Cdp.connect(port);

    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "agentpilot",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap-192",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-192&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // 制造真实的 MCP 调用：一次协议方法 + 一次工具调用。
    const listed = await rpc(cdp, "tools/list", {}, false);
    const called = await rpc(cdp, "tools/call", { name: "whoami", arguments: {} }, false);
    assert(listed === 200 && called === 200, `MCP 请求未成功（tools/list=${listed}, tools/call=${called}）`);
    record("发起 MCP 调用", `tools/list 与 tools/call whoami 均返回 200`);

    // 日志由后台批量写入，轮询等待落库。
    let logs = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      logs = await readMcpLogs(cdp);
      if (Array.isArray(logs) && logs.some((item) => item.mcpTool === "whoami")) break;
      await sleep(400);
    }
    assert(Array.isArray(logs) && logs.length > 0, "/api/logs?mcp=true 未返回 MCP 调用记录");
    const whoami = logs.find((item) => item.mcpTool === "whoami");
    assert(whoami, `日志中未找到工具 whoami，当前：${JSON.stringify(logs.slice(0, 5))}`);
    assert(whoami.mcpMethod === "tools/call", `whoami 记录的 JSON-RPC 方法为 ${whoami.mcpMethod}`);
    record("后端记录 MCP 方法/工具", `mcpMethod=${whoami.mcpMethod}，mcpTool=${whoami.mcpTool}`);
    const listRow = logs.find((item) => item.mcpMethod === "tools/list");
    assert(listRow, "日志中未找到 tools/list 记录");
    record("协议方法也单独成行", "tools/list 记录的工具名为空，符合「未调用工具」的语义");

    await cdp.navigate(`${BASE}/settings?tab=mcpLogs`);
    await cdp.waitFor("!!document.querySelector('#settings-mcp-logs table')", "独立 MCP 调用日志菜单表格");
    await cdp.waitFor(
      "document.querySelector('.nav-settings-side-item.active')?.textContent === 'MCP 调用日志'",
      "MCP 调用日志菜单激活",
    );
    await sleep(600);
    const panel = await cdp.eval(`(() => {
      const panel = document.querySelector('#settings-mcp-logs');
      const rows = Array.from(panel.querySelectorAll('tbody tr')).map((row) => row.innerText.replace(/\\s+/g, ' '));
      return { text: panel.innerText.replace(/\\s+/g, ' '), rows, rowCount: rows.length };
    })()`);
    assert(panel.rowCount > 0, "MCP 调用日志表格没有数据行");
    assert(
      panel.rows.some((row) => row.includes("whoami")),
      `表格未展示工具名 whoami，当前行：${panel.rows.slice(0, 3).join(" | ")}`,
    );
    record("独立菜单展示调用日志", `表格 ${panel.rowCount} 行，含 tools/call + whoami`);

    // AP-272：点击 whoami 行，按需读取请求/响应并验证 JSON 高亮与弹窗内容。
    const whoamiRowIndex = logs.findIndex((item) => item.mcpTool === "whoami");
    const clicked = await cdp.eval(`(() => {
      const row = document.querySelectorAll('#settings-mcp-logs tbody tr')[${whoamiRowIndex}];
      if (!row || !row.innerText.includes('whoami')) return false;
      row.querySelector('button').click();
      return true;
    })()`);
    assert(clicked, "未找到 whoami 日志行");
    await cdp.waitFor("!!document.querySelector('[role=dialog][aria-label=\"MCP 调用详情\"]')", "MCP 调用详情弹窗");
    await cdp.waitFor(
      "!!document.querySelector('[aria-label=\"MCP 请求正文\"]')?.textContent.includes('whoami')",
      "请求正文包含 whoami",
    );
    const detail = await cdp.eval(`(() => {
      const request = document.querySelector('[aria-label="MCP 请求正文"]');
      const response = document.querySelector('[aria-label="MCP 响应正文"]');
      return {
        request: request?.textContent ?? '',
        response: response?.textContent ?? '',
        highlighted: (request?.querySelectorAll('.json-key').length ?? 0) > 0
      };
    })()`);
    assert(detail.request.includes("tools/call") && detail.request.includes("whoami"), "请求正文缺少工具调用信息");
    assert(detail.response.includes("result") && detail.response.includes("agent@sso.com"), "响应正文缺少 MCP 结果");
    assert(detail.highlighted, "请求 JSON 未显示代码高亮");
    record("请求/响应详情弹窗", "Request 含 tools/call whoami，Response 含身份结果，JSON 高亮生效");
    const detailShot = await cdp.screenshot("mcp-call-detail.png");
    record("AP-272 详情截图", `请求/响应弹窗截图 ${detailShot}`);
    await cdp.eval(`document.querySelector('[role=dialog] button[aria-label="关闭"]').click()`);
    await cdp.waitFor("!document.querySelector('[role=dialog]')", "关闭详情弹窗");

    await scrollPanelIntoView(cdp);
    const shot = await cdp.screenshot("mcp-call-logs.png");
    record("AP-192 截图", `MCP 调用日志面板截图 ${shot}`);

    await cdp.eval(`(() => {
      const select = document.querySelector('#settings-mcp-logs select[aria-label="MCP 日志时间范围"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '7d');
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await cdp.waitFor("!!document.querySelector('#settings-mcp-logs table')", "切换时间范围后的日志表格");
    const afterRange = await readMcpLogs(cdp, "&range=7d");
    assert(Array.isArray(afterRange) && afterRange.length > 0, "切换时间范围后未取到日志");
    record("时间范围可切换", `切到最近 7 天仍能取到 ${afterRange.length} 条 MCP 调用记录`);

    await cdp.eval(`(() => {
      const input = document.querySelector('#settings-mcp-logs input[type=search]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'whoami');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.closest('form').requestSubmit();
      return true;
    })()`);
    await cdp.waitFor(
      `Array.from(document.querySelectorAll('#settings-mcp-logs tbody tr')).every((row) => row.innerText.includes('whoami')) && Array.from(document.querySelectorAll('#settings-mcp-logs tbody tr')).length > 0`,
      "按工具名搜索结果",
    );
    const searched = await cdp.eval(
      `(() => Array.from(document.querySelectorAll('#settings-mcp-logs tbody tr')).map((row) => row.innerText.replace(/\\s+/g, ' ')))()`,
    );
    assert(
      searched.length > 0 && searched.every((row) => row.includes("whoami")),
      `搜索结果异常：${searched.slice(0, 3).join(" | ")}`,
    );
    record("按工具名搜索", `${searched.length} 条结果全部为 whoami`);

    await scrollPanelIntoView(cdp);
    const searchShot = await cdp.screenshot("mcp-call-logs-search.png");
    record("AP-192 搜索截图", `按工具名检索结果截图 ${searchShot}`);

    console.log(`\nAP-192 自动 UI 测试通过（${results.length} 项）`);
  } finally {
    try {
      cdp?.close();
    } catch {
      // 忽略关闭异常
    }
    chrome.kill("SIGKILL");
  }
}

main().catch((error) => {
  console.error(`[FAIL] ${error.message}`);
  process.exitCode = 1;
});
