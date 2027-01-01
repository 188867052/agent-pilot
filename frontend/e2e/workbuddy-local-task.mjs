/**
 * AP-261 自动 UI 端到端测试：设置页「Agent 管理 → WorkBuddy 本机任务」。
 *
 * 运行：node e2e/workbuddy-local-task.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 打开 /settings?tab=agentManage → 断言「WorkBuddy 本机任务」区块与
 * 「本机任务指令」输入框可见 → 未配置/未授权时断言「前往授权」按钮禁用、点击「发送到本机 WorkBuddy」
 * 返回明确的后端错误提示 → 截图存 artifacts/ui-evidence/AP-261/。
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
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-261");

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

async function scrollPanelIntoView(cdp) {
  await cdp.eval(`(() => {
    const panel = document.querySelector('#settings-workbuddy-local-task');
    panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    return Math.round(panel.getBoundingClientRect().top);
  })()`);
  await sleep(400);
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `agent-pilot-e2e-ap261-${Date.now()}-${port}`);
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
        clientId: "jira",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap-261",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-261&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    await cdp.navigate(`${BASE}/settings?tab=agentManage`);
    await cdp.waitFor("!!document.querySelector('#settings-workbuddy-local-task')", "WorkBuddy 本机任务区块");
    await sleep(600);

    const panel = await cdp.eval(`(() => {
      const panel = document.querySelector('#settings-workbuddy-local-task');
      const text = panel.innerText.replace(/\\s+/g, ' ');
      const taskInput = panel.querySelector('input[aria-label="本机任务指令"]');
      const sendButton = Array.from(panel.querySelectorAll('button')).find((button) => button.innerText.includes('发送到本机 WorkBuddy'));
      return {
        text,
        hasTaskInput: Boolean(taskInput),
        sendButtonText: sendButton?.innerText ?? '',
        authorized: text.includes('已授权'),
        configured: text.includes('已配置') || text.includes('已保存')
      };
    })()`);
    assert(panel.hasTaskInput, "未找到「本机任务指令」输入框");
    assert(panel.sendButtonText.includes("发送到本机 WorkBuddy"), `未找到发送按钮，当前：${panel.sendButtonText}`);
    assert(panel.text.includes("WorkBuddy 本机任务"), `区块标题缺失：${panel.text.slice(0, 80)}`);
    record(
      "Agent 管理展示 WorkBuddy 本机任务",
      `输入框与「发送到本机 WorkBuddy」按钮可见，当前状态：${panel.configured ? "已配置" : "未配置"} / ${panel.authorized ? "已授权" : "未授权"}`,
    );

    if (!panel.authorized) {
      const authorizeDisabled = await cdp.eval(`(() => {
        const panel = document.querySelector('#settings-workbuddy-local-task');
        const button = Array.from(panel.querySelectorAll('button')).find((item) => item.innerText.trim() === '前往授权');
        return Boolean(button?.disabled);
      })()`);
      assert(authorizeDisabled, "未配置/未授权时「前往授权」按钮应禁用");

      await cdp.eval(`(() => {
        const input = document.querySelector('#settings-workbuddy-local-task input[aria-label="本机任务指令"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'AP-261 自动 UI 测试：请汇报当前状态');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await cdp.eval(`(() => {
        const panel = document.querySelector('#settings-workbuddy-local-task');
        const button = Array.from(panel.querySelectorAll('button')).find((item) => item.innerText.includes('发送到本机 WorkBuddy'));
        button.click();
        return true;
      })()`);
      await cdp.waitFor(
        `!!Array.from(document.querySelectorAll('#settings-agent-management [role=alert]')).find((node) => node.innerText.includes('WorkBuddy'))`,
        "未授权发送的错误提示",
      );
      const alertText = await cdp.eval(
        `(() => Array.from(document.querySelectorAll('#settings-agent-management [role=alert]')).map((node) => node.innerText).join(' | '))()`,
      );
      assert(
        alertText.includes("尚未配置") || alertText.includes("尚未完成 WorkBuddy 授权"),
        `错误提示不符合预期：${alertText}`,
      );
      record("未授权发送返回明确提示", alertText.slice(0, 120));
    } else {
      record("已完成授权", "跳过未授权提示断言，输入框与发送按钮可用");
    }

    await scrollPanelIntoView(cdp);
    const shot = await cdp.screenshot("workbuddy-local-task.png");
    record("AP-261 截图", `WorkBuddy 本机任务区块截图 ${shot}`);

    console.log(`\nAP-261 自动 UI 测试通过（${results.length} 项）`);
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
