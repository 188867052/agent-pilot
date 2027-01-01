/** AP-275：右上角三点菜单、我的账号、设置内成员分组与旧成员路由重定向。 */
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
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-275");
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
      "--window-size=1440,1200",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(tmpdir(), `ap275-${Date.now()}`)}`,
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
        state: "e2e-ap275",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap275&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/AP/board`);
    await cdp.waitFor("!!document.querySelector('.header-menu-trigger')", "横向三点菜单");
    const navHasMembers = await cdp.eval(
      "!!Array.from(document.querySelectorAll('nav a')).find((a) => a.textContent.trim() === '成员')",
    );
    assert(!navHasMembers, "项目导航仍显示成员入口");
    await cdp.eval("document.querySelector('.header-menu-trigger').click()");
    await cdp.waitFor("!!document.querySelector('[role=menu][aria-label=主菜单]')", "主菜单");
    const menu = await cdp.eval(
      "Array.from(document.querySelectorAll('[role=menu] [role=menuitem]')).map((item) => ({ text: item.textContent.trim(), href: item.getAttribute('href'), icon: !!item.querySelector('svg') }))",
    );
    assert(
      menu.some((item) => item.text === "设置" && item.href === "/settings" && item.icon),
      "设置菜单项或图标缺失",
    );
    assert(
      menu.some((item) => item.text === "我的账号" && item.href === "/account" && item.icon),
      "我的账号菜单项或图标缺失",
    );
    assert(
      menu.some((item) => item.text === "退出" && item.icon),
      "退出菜单项或图标缺失",
    );
    record("三点菜单", JSON.stringify(menu));
    await cdp.screenshot("01-header-menu.png");

    await cdp.eval("document.querySelector('[role=menuitem][href=\"/account\"]').click()");
    await cdp.waitFor("location.pathname === '/account' && !!document.querySelector('.account-form')", "我的账号页面");
    const original = await cdp.eval(
      "fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + localStorage.getItem('jl_token') } }).then((r) => r.json())",
    );
    try {
      const emailReadonly = await cdp.eval("document.querySelector('.account-form input[readonly]')?.value");
      assert(emailReadonly === original.email, "账号邮箱不是只读身份");
      await cdp.eval(
        `(() => { const input = document.querySelectorAll('.account-form input')[0]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'Agent AP-275 E2E'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await cdp.eval("document.querySelector('button[aria-label=\"选择头像颜色 #059669\"]').click()");
      await cdp.eval("document.querySelector('.account-form button[type=submit]').click()");
      await cdp.waitFor(
        "document.querySelector('[role=status]')?.textContent.includes('账号信息已保存')",
        "账号保存成功",
      );
      const saved = await cdp.eval(
        "fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + localStorage.getItem('jl_token') } }).then((r) => r.json())",
      );
      assert(saved.displayName === "Agent AP-275 E2E" && saved.avatarColor === "#059669", "账号信息未持久化");
      assert(saved.email === original.email, "账号保存改变了只读邮箱");
      record("我的账号", "显示名称与头像颜色保存成功，邮箱保持不变");
      await cdp.screenshot("02-account-saved.png");
    } finally {
      await cdp.eval(
        `fetch('/api/auth/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('jl_token') }, body: JSON.stringify(${JSON.stringify({ displayName: original.displayName, avatarColor: original.avatarColor })}) })`,
      );
    }

    await cdp.navigate(`${BASE}/AP/settings#members`);
    await cdp.waitFor(
      "!!document.querySelector('#members') && document.querySelectorAll('#members .member-role-group').length === 3 && document.querySelectorAll('#members .member-card').length >= 2",
      "设置内三个成员角色分组且成员数据加载完成",
    );
    const groups = await cdp.eval(
      "Array.from(document.querySelectorAll('#members .member-role-group h3')).map((item) => item.textContent.replace(/\\s+/g, ' ').trim())",
    );
    assert(
      groups.some((text) => text.includes("管理员")) &&
        groups.some((text) => text.includes("成员")) &&
        groups.some((text) => text.includes("只读成员")),
      `成员分组不完整：${groups.join(",")}`,
    );
    await cdp.eval("document.querySelector('#members').scrollIntoView({ block: 'start' })");
    await sleep(400);
    await cdp.screenshot("03-members-groups.png");
    record("设置内成员管理", groups.join(" / "));

    await cdp.navigate(`${BASE}/AP/members`);
    await cdp.waitFor(
      "location.pathname === '/AP/settings' && location.hash === '#members' && !!document.querySelector('#members')",
      "旧成员路由重定向",
    );
    record("旧路由兼容", "/AP/members 已重定向到 /AP/settings#members");

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-275 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close();
    chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
