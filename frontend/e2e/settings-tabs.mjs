/** AP-276：设置页左侧目录保留，状态设置 / MCP 调用日志 / Agent 处理日志合并为对应目录项内容区顶部的 Tab；顶部全局导航去掉「设置」。 */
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
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-276");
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
    await sleep(700);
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

const clickSidebar = (label) =>
  `(() => { const item = Array.from(document.querySelectorAll('.nav-settings-side-item')).find((el) => el.textContent.trim() === ${JSON.stringify(label)}); if (!item) return false; item.click(); return true; })()`;
const clickSubtab = (label) =>
  `(() => { const item = Array.from(document.querySelectorAll('.nav-settings-subtab')).find((el) => el.textContent.trim() === ${JSON.stringify(label)}); if (!item) return false; item.click(); return true; })()`;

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
      `--user-data-dir=${join(tmpdir(), `ap276-${Date.now()}`)}`,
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
        state: "e2e-ap276",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap276&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor(
      "!!document.querySelector('.nav-settings-sidebar') && document.querySelectorAll('.nav-settings-side-item').length > 0",
      "设置页加载",
    );
    const topTabs = await cdp.eval(
      "Array.from(document.querySelectorAll('.global-tabs a.tab')).map((el) => el.textContent.trim())",
    );
    assert(!topTabs.includes("设置"), `顶部全局导航仍显示设置：${topTabs.join(",")}`);
    assert(topTabs.join(",") === "项目,看板,列表,仪表盘", `顶部全局导航不符合预期：${topTabs.join(",")}`);
    record("顶部全局导航", `仅保留 ${topTabs.join(" / ")}，不再有「设置」`);

    const sidebar = await cdp.eval(
      "Array.from(document.querySelectorAll('.nav-settings-side-item')).map((el) => el.textContent.trim())",
    );
    assert(
      sidebar.join(",") === "显示设置,项目设置,API 日志,API 响应统计,服务管理,MCP,Release 日志,Agent 管理,系统监控",
      `左侧目录不符合预期：${sidebar.join(",")}`,
    );
    record("左侧目录", sidebar.join(" / "));

    // 显示设置目录项：顶部 Tab 承载 显示设置 / 状态设置。
    const displaySubtabs = await cdp.eval(
      "Array.from(document.querySelectorAll('.nav-settings-subtab')).map((el) => el.textContent.trim())",
    );
    assert(displaySubtabs.join(",") === "显示设置,状态设置", `显示设置子 Tab 不符合预期：${displaySubtabs.join(",")}`);
    assert(await cdp.eval("!!document.querySelector('table[aria-label=\"系统变量表\"]')"), "显示设置内容未渲染");
    assert(await cdp.eval(clickSubtab("状态设置")), "未找到状态设置 Tab");
    await cdp.waitFor(
      "location.search.includes('tab=status') && !!document.querySelector('table[aria-label=\"Ticket 状态配置\"]')",
      "状态设置 Tab 内容",
    );
    assert(
      await cdp.eval("document.querySelector('.nav-settings-side-item.active')?.textContent.trim() === '显示设置'"),
      "切到状态设置后左侧目录高亮错误",
    );
    assert(
      await cdp.eval("document.querySelector('.nav-settings-subtab.active')?.textContent.trim() === '状态设置'"),
      "状态设置 Tab 未高亮",
    );
    record("显示设置 → 状态设置", "状态配置表格在内容区顶部 Tab 内切换，左侧目录仍高亮「显示设置」");
    await cdp.screenshot("01-display-status-tab.png");

    // MCP 目录项：顶部 Tab 承载 MCP 服务 / MCP 调用日志。
    assert(await cdp.eval(clickSidebar("MCP")), "未找到 MCP 目录项");
    await cdp.waitFor(
      "location.search.includes('tab=mcp') && !!document.querySelector('#settings-mcp')",
      "MCP 服务区域",
    );
    const mcpSubtabs = await cdp.eval(
      "Array.from(document.querySelectorAll('.nav-settings-subtab')).map((el) => el.textContent.trim())",
    );
    assert(mcpSubtabs.join(",") === "MCP 服务,MCP 调用日志", `MCP 子 Tab 不符合预期：${mcpSubtabs.join(",")}`);
    assert(await cdp.eval(clickSubtab("MCP 调用日志")), "未找到 MCP 调用日志 Tab");
    await cdp.waitFor(
      "location.search.includes('tab=mcpLogs') && !!document.querySelector('#settings-mcp-logs') && !!document.querySelector('table[aria-label=\"MCP 调用日志\"]')",
      "MCP 调用日志 Tab 内容",
    );
    assert(
      await cdp.eval("document.querySelector('.nav-settings-side-item.active')?.textContent.trim() === 'MCP'"),
      "MCP 调用日志 Tab 下左侧目录未高亮 MCP",
    );
    assert(await cdp.eval("!document.querySelector('#settings-mcp')"), "MCP 调用日志 Tab 不应同时显示 MCP 服务说明");
    record("MCP → MCP 调用日志", "调用日志合并为「MCP」目录项顶部 Tab，左侧目录不再单列");
    await cdp.screenshot("02-mcp-call-logs-tab.png");

    // Agent 管理目录项：顶部 Tab 承载 Agent 管理 / Agent 处理日志。
    assert(await cdp.eval(clickSidebar("Agent 管理")), "未找到 Agent 管理目录项");
    await cdp.waitFor(
      "location.search.includes('tab=agentManage') && !!document.querySelector('#settings-agent-management')",
      "Agent 管理区域",
    );
    const agentSubtabs = await cdp.eval(
      "Array.from(document.querySelectorAll('.nav-settings-subtab')).map((el) => el.textContent.trim())",
    );
    assert(
      agentSubtabs.join(",") === "Agent 管理,Agent 处理日志",
      `Agent 子 Tab 不符合预期：${agentSubtabs.join(",")}`,
    );
    assert(await cdp.eval(clickSubtab("Agent 处理日志")), "未找到 Agent 处理日志 Tab");
    await cdp.waitFor(
      "location.search.includes('tab=agents') && !!document.querySelector('#settings-agent-activity-logs')",
      "Agent 处理日志 Tab 内容",
    );
    assert(
      await cdp.eval("document.querySelector('.nav-settings-side-item.active')?.textContent.trim() === 'Agent 管理'"),
      "Agent 处理日志 Tab 下左侧目录未高亮 Agent 管理",
    );
    record("Agent 管理 → Agent 处理日志", "处理日志合并为「Agent 管理」目录项顶部 Tab，左侧目录不再单列");
    await cdp.screenshot("03-agent-activity-log-tab.png");

    // 直达链接兼容：/settings?tab=mcpLogs 与右上角菜单的「设置」入口。
    await cdp.navigate(`${BASE}/settings?tab=mcpLogs`);
    await cdp.waitFor(
      "!!document.querySelector('#settings-mcp-logs') && document.querySelector('.nav-settings-subtab.active')?.textContent.trim() === 'MCP 调用日志'",
      "旧链接直达 MCP 调用日志",
    );
    await cdp.eval("document.querySelector('.header-menu-trigger').click()");
    await cdp.waitFor("!!document.querySelector('[role=menu] a[href=\"/settings\"]')", "右上角菜单设置入口");
    await cdp.eval("document.querySelector('[role=menu] a[href=\"/settings\"]').click()");
    await cdp.waitFor(
      "location.pathname === '/settings' && location.search === '' && !!document.querySelector('#settings-system')",
      "右上角菜单进入设置",
    );
    record("入口与旧链接", "右上角三点菜单「设置」可进入设置页；/settings?tab=mcpLogs 直达 MCP 调用日志 Tab");

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-276 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close();
    chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
