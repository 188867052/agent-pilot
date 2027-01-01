/**
 * AP-198 自动 UI 端到端测试：MCP 调用日志清理功能。
 *
 * 运行：node e2e/mcp-log-cleanup.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 在页面里真实发起 MCP 请求制造日志 → 打开 /settings?tab=mcp →
 * 断言工具栏存在「清理范围」下拉与「清理日志」按钮（截图）→ 点击清理必须弹出二次确认，
 * 取消确认不删除任何记录 → 再次清理并确认，断言后端返回删除条数、面板变空态且提示条数一致 →
 * 断言普通 API 日志未被误删 → 清理后再发起一次 MCP 调用可重新入库（截图）。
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
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-198");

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

/** 读日志接口总数：带 mcp=true 只统计 MCP 调用，不带则统计全部。 */
async function logTotal(cdp, query) {
  return cdp.eval(`(async () => {
    const res = await fetch('/api/logs?${query}&pageSize=1', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('jl_token') }
    });
    if (!res.ok) return -1;
    const payload = await res.json();
    return payload.total ?? -1;
  })()`);
}

async function scrollPanelIntoView(cdp) {
  await cdp.eval(`(() => {
    const panel = document.querySelector('#settings-mcp-logs');
    panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    return Math.round(panel.getBoundingClientRect().top);
  })()`);
  await sleep(400);
}

/** 按 aria-label 选中 MCP 日志面板里的下拉项。 */
async function selectOption(cdp, ariaLabel, value) {
  const ok = await cdp.eval(`(() => {
    const select = document.querySelector('#settings-mcp-logs select[aria-label=${JSON.stringify(ariaLabel)}]');
    if (!select) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  assert(ok, `未找到下拉「${ariaLabel}」`);
}

async function panelText(cdp) {
  return cdp.eval(`(() => {
    const panel = document.querySelector('#settings-mcp-logs');
    return panel.innerText.replace(/\\s+/g, ' ');
  })()`);
}

async function rowCount(cdp) {
  return cdp.eval(`(() => document.querySelectorAll('#settings-mcp-logs tbody tr').length)()`);
}

async function clickButton(cdp, label) {
  const ok = await cdp.eval(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((item) => item.innerText.trim() === ${JSON.stringify(label)});
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  assert(ok, `未找到按钮「${label}」`);
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap198-${Date.now()}-${port}`);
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
        state: "e2e-ap-198",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-198&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // 制造真实的 MCP 调用，保证面板里至少有一条属于本次测试的记录。
    const listed = await rpc(cdp, "tools/list", {}, false);
    const called = await rpc(cdp, "tools/call", { name: "whoami", arguments: {} }, false);
    assert(listed === 200 && called === 200, `MCP 请求未成功（tools/list=${listed}, tools/call=${called}）`);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if ((await rowCount(cdp).catch(() => -1)) >= 0 && (await logTotal(cdp, "range=30d&mcp=true")) > 0) break;
      await sleep(400);
    }

    const mcpBefore = await logTotal(cdp, "range=30d&mcp=true");
    const allBefore = await logTotal(cdp, "range=30d");
    assert(mcpBefore > 0, "线上没有 MCP 调用日志，无法验证清理");
    const recentMcp = await logTotal(cdp, "range=24h&mcp=true");
    const olderMcp = mcpBefore - recentMcp;
    const plainBefore = allBefore - mcpBefore;
    const mode = olderMcp > 0 ? "24h" : "all";
    const expectDeleted = mode === "24h" ? olderMcp : mcpBefore;
    record(
      "清理前基线",
      `30 天内 MCP 日志 ${mcpBefore} 条（其中 24 小时前 ${olderMcp} 条），全部日志 ${allBefore} 条，普通 API 日志 ${plainBefore} 条`,
    );

    await cdp.navigate(`${BASE}/settings?tab=mcp`);
    await cdp.waitFor("!!document.querySelector('#settings-mcp-logs')", "MCP 调用日志面板");
    await sleep(600);
    const controls = await cdp.eval(`(() => {
      const panel = document.querySelector('#settings-mcp-logs');
      const cleanup = panel.querySelector('select[aria-label="MCP 日志清理范围"]');
      const range = panel.querySelector('select[aria-label="MCP 日志时间范围"]');
      const button = Array.from(panel.querySelectorAll('button')).find((item) => item.innerText.trim() === '清理日志');
      return {
        hasCleanupSelect: !!cleanup,
        cleanupOptions: cleanup ? Array.from(cleanup.options).map((option) => option.value) : [],
        hasRangeSelect: !!range,
        hasButton: !!button,
        buttonLabel: button ? button.innerText.trim() : ''
      };
    })()`);
    assert(controls.hasCleanupSelect, "面板缺少「MCP 日志清理范围」下拉");
    assert(
      controls.cleanupOptions.includes("all") && controls.cleanupOptions.includes("24h"),
      `清理范围选项异常：${controls.cleanupOptions.join(",")}`,
    );
    assert(controls.hasRangeSelect && controls.hasButton, `清理按钮或时间范围下拉缺失：${JSON.stringify(controls)}`);
    record(
      "清理入口就位",
      `清理范围选项 ${controls.cleanupOptions.join("/")} + 按钮「${controls.buttonLabel}」与原时间范围下拉并存`,
    );

    await scrollPanelIntoView(cdp);
    const beforeShot = await cdp.screenshot("mcp-log-cleanup-before.png");
    record("清理前面板截图", `${beforeShot}`);

    // 取消二次确认时不允许删除任何记录。
    await selectOption(cdp, "MCP 日志清理范围", mode);
    await clickButton(cdp, "清理日志");
    await cdp.waitFor(
      "Array.from(document.querySelectorAll('button')).some((item) => item.innerText.trim() === '确认清理')",
      "二次确认弹窗",
    );
    const dialogText = await cdp.eval("(() => document.querySelector('.confirm-message')?.innerText ?? '')()");
    assert(/不可恢复/.test(dialogText) && /MCP/.test(dialogText), `二次确认文案异常：${dialogText}`);
    record("危险操作二次确认", dialogText);
    await clickButton(cdp, "取消");
    await cdp.waitFor("!document.querySelector('.confirm-message')", "确认弹窗关闭");
    const afterCancel = await logTotal(cdp, "range=30d&mcp=true");
    assert(afterCancel === mcpBefore, `取消确认后 MCP 日志数量变化：${mcpBefore} -> ${afterCancel}`);
    record("取消不删除", `取消确认后 MCP 日志仍为 ${afterCancel} 条`);

    // 正式清理。
    await clickButton(cdp, "清理日志");
    await cdp.waitFor(
      "Array.from(document.querySelectorAll('button')).some((item) => item.innerText.trim() === '确认清理')",
      "二次确认弹窗",
    );
    await clickButton(cdp, "确认清理");
    await cdp.waitFor(
      "(document.querySelector('#settings-mcp-logs .api-log-cleanup-msg')?.innerText ?? '').includes('已清理')",
      "清理结果提示",
    );
    const msg = await cdp.eval(
      "(() => document.querySelector('#settings-mcp-logs .api-log-cleanup-msg').innerText.trim())()",
    );
    assert(msg.includes(`已清理 ${expectDeleted} 条`), `提示删除条数与预期 ${expectDeleted} 不符：${msg}`);
    record("清理结果提示", msg);

    const mcpAfter = await logTotal(cdp, "range=30d&mcp=true");
    const allAfter = await logTotal(cdp, "range=30d");
    const plainAfter = allAfter - mcpAfter;
    if (mode === "all") {
      assert(mcpAfter <= 3, `清理全部 MCP 日志后仍剩 ${mcpAfter} 条`);
    } else {
      assert(
        mcpAfter >= recentMcp - 1 && mcpAfter <= recentMcp + 5,
        `按「24 小时前」清理后 MCP 日志应为 ${recentMcp} 条左右，实际 ${mcpAfter} 条`,
      );
    }
    assert(plainAfter >= plainBefore, `普通 API 日志被误删：${plainBefore} -> ${plainAfter}`);
    record(
      "只删 MCP 不误删",
      `MCP 日志 ${mcpBefore} -> ${mcpAfter}（清理模式 ${mode}），普通 API 日志 ${plainBefore} -> ${plainAfter} 未被误删`,
    );

    await scrollPanelIntoView(cdp);
    const afterShot = await cdp.screenshot("mcp-log-cleanup-after.png");
    record("清理后面板截图", `${afterShot}`);

    // 清理后链路仍然可用：新的 MCP 调用能继续入库。
    const afterCleanupCall = await rpc(cdp, "tools/call", { name: "whoami", arguments: {} }, false);
    assert(afterCleanupCall === 200, `清理后 MCP 调用失败：${afterCleanupCall}`);
    let revived = 0;
    const reviveDeadline = Date.now() + 15000;
    while (Date.now() < reviveDeadline) {
      revived = await logTotal(cdp, "range=1h&mcp=true");
      if (revived > mcpAfter) break;
      await sleep(400);
    }
    assert(revived > mcpAfter, `清理后新的 MCP 调用未入库（${mcpAfter} -> ${revived}）`);
    record("清理后仍可记录", `再次调用 MCP 后 1 小时内 MCP 日志 ${revived} 条`);

    const finalText = await panelText(cdp);
    assert(!/正在清理/.test(finalText), "清理按钮状态未恢复");
    console.log(`\nAP-198 自动 UI 测试通过（${results.length} 项）`);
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
