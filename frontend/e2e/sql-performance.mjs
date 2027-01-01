/** AP-346：设置中的全项目 SQL 性能统计页面与敏感参数保护。 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const BASE = (process.env.E2E_BASE ?? "https://117.62.207.234:8482").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "https://117.62.207.234:8483").replace(/\/$/, "");
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-346");
const CHROME = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
]
  .filter(Boolean)
  .find(existsSync);
if (!CHROME) throw new Error("未找到 Chrome，请设置 E2E_CHROME");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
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
    if (response.result?.exceptionDetails) throw new Error(JSON.stringify(response.result.exceptionDetails));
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
      `--user-data-dir=${join(tmpdir(), `ap346-${Date.now()}`)}`,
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
        email: process.env.E2E_EMAIL ?? "agent@sso.com",
        password: process.env.E2E_PASSWORD ?? "123",
        clientId: "agentpilot",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap346",
        next: "/",
      }),
    }).then((response) => response.json());
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap346&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    await cdp.navigate(`${BASE}/settings?tab=sqlPerformance`);
    await cdp.waitFor(
      "!!document.querySelector('#settings-sql-performance .api-performance-summary')",
      "SQL 性能统计页",
    );
    const state = await cdp.eval(`({
      title: document.querySelector('#settings-sql-performance h2')?.textContent,
      desc: document.querySelector('#settings-sql-performance .api-performance-heading p')?.textContent ?? '',
      placeholder: document.querySelector('input[aria-label="搜索数据库对象"]')?.getAttribute('placeholder') ?? '',
      objectTable: !!document.querySelector('table[aria-label="SQL 对象性能统计"]'),
      search: !!document.querySelector('input[aria-label="搜索数据库对象"]'),
      range: !!document.querySelector('select[aria-label="SQL 统计时间范围"]'),
      refresh: Array.from(document.querySelectorAll('button')).some((el) => el.textContent.includes('刷新统计')),
      exposesParameters: document.body.innerText.includes('ParametersJson') || document.body.innerText.includes('"Password"')
    })`);
    assert(
      state.title === "SQL 性能统计" && state.search && state.range && state.refresh,
      `页面控件缺失：${JSON.stringify(state)}`,
    );
    assert(
      state.desc.includes("全部 SQL") && state.placeholder.includes("SQL 语句"),
      `文案未覆盖全部 SQL：${JSON.stringify(state)}`,
    );
    assert(!state.exposesParameters, "页面暴露了 SQL 参数");
    await cdp.screenshot("sql-performance.png");
    // 搜索直接 SQL 语句，确认非存储过程/视图的 SQL 也进入统计
    await cdp.eval(
      `(() => { const input = document.querySelector('input[aria-label="搜索数据库对象"]'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(input, 'SELECT'); input.dispatchEvent(new Event('input', { bubbles: true })); input.closest('form').requestSubmit(); return true; })()`,
    );
    await cdp.waitFor(
      `Array.from(document.querySelectorAll('table[aria-label="SQL 对象性能统计"] tbody tr')).some((tr) => tr.innerText.includes('SQL 语句'))`,
      "SQL 语句统计行",
    );
    const sqlRows = await cdp.eval(`({
      rowCount: document.querySelectorAll('table[aria-label="SQL 对象性能统计"] tbody tr').length,
      hasSqlType: document.body.innerText.includes('SQL 语句'),
      sample: Array.from(document.querySelectorAll('table[aria-label="SQL 对象性能统计"] tbody tr')).slice(0, 3).map((tr) => tr.innerText.replace(/\\s+/g, ' ').slice(0, 160)),
      exposesParameters: document.body.innerText.includes('ParametersJson') || document.body.innerText.includes('"Password"')
    })`);
    assert(sqlRows.rowCount > 0 && sqlRows.hasSqlType, `未展示 SQL 语句类型：${JSON.stringify(sqlRows)}`);
    assert(!sqlRows.exposesParameters, "搜索结果暴露了 SQL 参数");
    await cdp.screenshot("sql-performance-sql-statements.png");
    writeFileSync(
      join(EVIDENCE, "results.json"),
      JSON.stringify(
        [
          {
            name: "AP-346 SQL 性能统计（全部 SQL）",
            detail: "设置页入口、摘要与查询控件正常；直接 SQL 语句与存储过程/视图同样进入统计；未展示执行参数",
            objectTable: state.objectTable,
            sqlRows,
          },
        ],
        null,
        2,
      ),
    );
    console.log("AP-346 E2E 通过：SQL 性能统计覆盖全部 SQL 且未暴露参数");
  } finally {
    cdp?.close();
    chrome.kill();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
