/** AP-329：UI 优化线上回归（标题、评论富文本、业务指标、列表执行列、系统告警）。 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const BASE = (process.env.E2E_BASE ?? "https://117.62.207.234:8482").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "https://117.62.207.234:8483").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const ISSUE_KEY = process.env.E2E_ISSUE_KEY ?? "AP-329";
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-329");
const CHROME = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
]
  .filter(Boolean)
  .find(existsSync);
if (!CHROME) throw new Error("未找到 Chrome，请设置 E2E_CHROME");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
const record = (name, detail) => {
  results.push({ name, detail });
  console.log(`[PASS] ${name}: ${detail}`);
};
async function getJson(url) {
  const response = await fetch(url);
  assert(response.ok, `${url} 返回 ${response.status}`);
  return response.json();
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
    const page = (await getJson(`http://127.0.0.1:${port}/json`)).find((item) => item.type === "page");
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
    return new Promise((ready, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 超时`));
      }, 20000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        message.error ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`)) : ready(message);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const response = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (response.result?.exceptionDetails)
      throw new Error(`页面异常：${JSON.stringify(response.result.exceptionDetails)}`);
    return response.result?.result?.value;
  }
  async waitFor(expression, label, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {}
      await sleep(200);
    }
    throw new Error(`等待超时：${label}`);
  }
  async navigate(url) {
    await this.send("Page.navigate", { url });
    await sleep(800);
  }
  async screenshot(name) {
    mkdirSync(EVIDENCE, { recursive: true });
    const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(EVIDENCE, name);
    writeFileSync(path, Buffer.from(shot.result.data, "base64"));
    return path;
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 100);
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1440,900",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(tmpdir(), `ap329-${Date.now()}`)}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let cdp;
  try {
    for (let i = 0; i < 50; i += 1) {
      try {
        await getJson(`http://127.0.0.1:${port}/json/version`);
        break;
      } catch {
        await sleep(200);
      }
    }
    cdp = await Cdp.connect(port);
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "agentpilot",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap329",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap329&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/issues/${ISSUE_KEY}`);
    await cdp.waitFor("!!document.querySelector('.comment-form .rich-toolbar')", "评论富文本工具栏");
    const title = await cdp.eval("document.title");
    assert(title.includes("Agent Pilot") && title.includes(ISSUE_KEY), `Tab 标题缺少项目或工单：${title}`);
    assert(
      await cdp.eval(
        "!!document.querySelector('.comment-form .rich-toolbar [title=\"代码块\"]') && !!document.querySelector('.comment-form .rich-toolbar [title=\"插入链接\"]')",
      ),
      "评论工具栏不完整",
    );
    record("详情页标题与评论编辑器", `Tab 标题为「${title}」，默认展示加粗/代码块/链接等完整工具栏`);
    await cdp.screenshot("01-issue-title-comment-editor.png");

    await cdp.navigate(`${BASE}/settings?tab=businessMetrics`);
    await cdp.waitFor("!!document.querySelector('.business-metrics-filter')", "业务指标筛选器");
    const filters = await cdp.eval(`Array.from(document.querySelectorAll('.business-metrics-filter')).map((el) => {
      const rect = el.getBoundingClientRect(); const select = el.querySelector('select').getBoundingClientRect();
      return { text: el.textContent.trim(), height: Math.round(rect.height), selectHeight: Math.round(select.height), whiteSpace: getComputedStyle(el).whiteSpace };
    })`);
    assert(
      filters.length === 2 && filters.every((item) => item.height <= 34 && item.whiteSpace === "nowrap"),
      `业务指标标签换行：${JSON.stringify(filters)}`,
    );
    record("业务指标标签", `项目与时间范围标签均单行：${JSON.stringify(filters)}`);
    await cdp.screenshot("02-business-metrics-filters.png");

    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor("!!document.querySelector('.all-issues-table')", "全局 issue 列表");
    const headers = await cdp.eval(
      "Array.from(document.querySelectorAll('.all-issues-table thead th')).map((el) => el.textContent.trim())",
    );
    assert(headers.includes("自动 Merge") && headers.includes("Hotfix"), `列表缺少执行列：${headers.join(",")}`);
    const flags = await cdp.eval("document.querySelectorAll('.all-issues-table tbody .boolean-chip').length");
    assert(flags > 0, "列表未渲染执行标记");
    record("全局列表执行列", `表头包含自动 Merge / Hotfix，当前页渲染 ${flags} 个标记`);
    await cdp.screenshot("03-global-issue-execution-columns.png");

    await cdp.navigate(`${BASE}/settings?tab=alerts`);
    await cdp.waitFor(
      "!!document.querySelector('.system-alert-summary') && !!document.querySelector('.system-alerts-table')",
      "系统告警面板",
    );
    const alertUi = await cdp.eval(`({
      cards: document.querySelectorAll('.system-alert-stat').length,
      severities: document.querySelectorAll('.system-alerts-table .alert-severity').length,
      statuses: document.querySelectorAll('.system-alerts-table .alert-status-chip').length,
      open: document.querySelector('[data-testid="alert-open-count"]')?.textContent.trim()
    })`);
    assert(
      alertUi.cards === 3 && alertUi.severities > 0 && alertUi.statuses > 0,
      `告警 UI 不完整：${JSON.stringify(alertUi)}`,
    );
    record("系统告警 UI", `3 张概览卡、级别/状态徽章与详情层级已渲染；待确认 ${alertUi.open}`);
    await cdp.screenshot("04-system-alerts-redesign.png");

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-329 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close();
    chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
