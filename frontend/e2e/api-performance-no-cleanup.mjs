/** AP-342 追修：API 响应速度统计页不再显示重复的数据清理入口。 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const BASE = (process.env.E2E_BASE ?? "https://117.62.207.234:8482").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "https://117.62.207.234:8483").replace(/\/$/, "");
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-342");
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
      `--user-data-dir=${join(tmpdir(), `ap342-${Date.now()}`)}`,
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
        state: "e2e-ap342-fix",
        next: "/",
      }),
    }).then((response) => response.json());
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap342-fix&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    await cdp.navigate(`${BASE}/settings?tab=performance`);
    await cdp.waitFor("!!document.querySelector('#settings-api-performance .api-performance-summary')", "性能统计页");
    const state = await cdp.eval(`({
      cleanupText: document.body.innerText.includes('清理历史数据'),
      cleanupButton: Array.from(document.querySelectorAll('button')).some((el) => el.textContent.includes('清理历史日志')),
      cleanupSelect: !!document.querySelector('select[aria-label="清理时间范围"]'),
      refresh: Array.from(document.querySelectorAll('button')).some((el) => el.textContent.includes('刷新统计')),
      range: !!document.querySelector('select[aria-label="统计时间范围"]')
    })`);
    assert(
      !state.cleanupText && !state.cleanupButton && !state.cleanupSelect,
      `仍存在清理入口：${JSON.stringify(state)}`,
    );
    assert(state.refresh && state.range, "性能统计核心控件缺失");
    await cdp.screenshot("api-performance-no-cleanup.png");
    writeFileSync(
      join(EVIDENCE, "results.json"),
      JSON.stringify([{ name: "AP-342 追修", detail: "性能统计页无清理入口，统计范围与刷新控件正常" }], null, 2),
    );
    console.log("AP-342 追修 E2E 通过：性能统计页无清理入口，核心统计控件正常");
  } finally {
    cdp?.close();
    chrome.kill();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
