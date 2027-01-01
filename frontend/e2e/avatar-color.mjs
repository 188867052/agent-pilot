/**
 * AP-123 自动 UI 端到端测试：不同用户的头像 icon 颜色必须不同。
 *
 * 运行：node e2e/avatar-color.mjs（`npm run test:e2e` 会依次跑 board-sort 与本脚本）
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 进入一条有多位评论人的 issue 详情页 → 采集评论头像的计算色值 →
 * 断言「不同邮箱颜色不同」「同一邮箱颜色一致」→ 截图存 artifacts/ui-evidence/AP-123/。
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
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-123");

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

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap123-${Date.now()}-${port}`);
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
  try {
    await waitForCdp(port);
    cdp = await Cdp.connect(port);

    // 1) SSO 登录
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "jira",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap-123",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-123&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // 2) 找一条有多位评论人的 issue，保证页面上能同时出现不同用户头像
    const target = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const res = await fetch('/api/projects/AP/issues?sort=updated', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('issues api ' + res.status);
      const issues = await res.json();
      const picked = issues
        .filter((issue) => (issue.commentCount ?? 0) >= 2)
        .sort((a, b) => (b.commentCount ?? 0) - (a.commentCount ?? 0))[0];
      return picked ? picked.key : null;
    })()`);
    assert(target, "没有找到含 2 条以上评论的 issue，无法校验多用户头像颜色");
    await cdp.navigate(`${BASE}/p/issues/${target}`);
    await cdp.waitFor("document.querySelectorAll('.comment .avatar').length >= 2", "评论头像渲染");

    // 3) 采集「邮箱 → 头像计算色」映射
    const snapshot = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('.avatar-tooltip-host')].map((host) => {
        const avatar = host.querySelector('.avatar');
        const label = host.getAttribute('aria-label') ?? '';
        const email = label.split(' · ').map((part) => part.trim()).find((part) => part.includes('@')) ?? '';
        return avatar && email
          ? { email, color: getComputedStyle(avatar).backgroundColor, name: label.split(' · ')[0] }
          : null;
      }).filter(Boolean);
      return rows;
    })()`);
    assert(snapshot.length >= 2, `页面上带邮箱的头像不足 2 个：${JSON.stringify(snapshot)}`);

    const byEmail = new Map();
    for (const row of snapshot) {
      const existing = byEmail.get(row.email);
      if (existing) {
        assert(existing === row.color, `同一邮箱 ${row.email} 出现了两种颜色：${existing} / ${row.color}`);
      } else {
        byEmail.set(row.email, row.color);
      }
    }
    const distinctEmails = [...byEmail.keys()];
    const distinctColors = new Set(byEmail.values());
    assert(distinctEmails.length >= 2, `详情页只出现 1 个用户（${distinctEmails.join(",")}），无法验证区分度`);
    assert(
      distinctColors.size === distinctEmails.length,
      `不同用户头像颜色没有区分开：${JSON.stringify([...byEmail.entries()])}`,
    );
    record(
      "AP-123 不同用户头像颜色不同",
      `${distinctEmails.length} 位用户（${distinctEmails.join("、")}）分别对应 ${distinctColors.size} 种颜色：${JSON.stringify([...byEmail.entries()])}`,
    );

    // 截图前滚到评论区，保证证据图里能直接看到不同用户的头像配色
    await cdp.eval(`(() => {
      const target = document.querySelector('.comment') ?? document.querySelector('.comments-list');
      target?.scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await sleep(400);
    const shot = await cdp.screenshot("comment-avatar-colors.png");
    record("AP-123 截图", `评论头像配色截图 ${shot}`);
    // 4) 项目仪表盘「负责人负载」同样按邮箱取色（后端 AssigneeCountDto 下发 email）
    await cdp.navigate(`${BASE}/p/AP/dashboard`);
    await cdp.waitFor("document.querySelectorAll('.assignee-list .avatar').length >= 2", "仪表盘负责人头像");
    const dashboardColors = await cdp.eval(`(() => {
      return [...document.querySelectorAll('.assignee-list .avatar-tooltip-host')].map((host) => {
        const avatar = host.querySelector('.avatar');
        const label = host.getAttribute('aria-label') ?? '';
        const email = label.split(' · ').map((part) => part.trim()).find((part) => part.includes('@')) ?? '';
        return email ? { email, color: getComputedStyle(avatar).backgroundColor } : null;
      }).filter(Boolean);
    })()`);
    const dashboardEmails = new Set(dashboardColors.map((row) => row.email));
    const dashboardColorSet = new Set(dashboardColors.map((row) => row.color));
    assert(
      dashboardEmails.size < 2 || dashboardColorSet.size === dashboardEmails.size,
      `仪表盘负责人头像颜色未按用户区分：${JSON.stringify(dashboardColors)}`,
    );
    const dashShot = await cdp.screenshot("dashboard-assignee-colors.png");
    record(
      "AP-123 仪表盘负责人头像",
      `${dashboardEmails.size} 位负责人 / ${dashboardColorSet.size} 种颜色，截图 ${dashShot}`,
    );

    console.log(`\nAP-123 自动 UI 测试通过（${results.length} 项）`);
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
