/**
 * AP-194 自动 UI 端到端测试：仪表盘统计卡片与面板标题必须显示合适的 icon。
 *
 * 运行：node e2e/dashboard-icons.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 全局仪表盘（/dashboard）→ 项目仪表盘（/p/AP/dashboard）→
 * 断言「4 个 KPI 卡片各含 1 个图标」「6 个面板标题各含 1 个图标」「完成率含图标」
 * 「图标真实可见（有底色 + 内含 svg）」→ 截图存 artifacts/ui-evidence/AP-194/。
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
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-194");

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

const SNAPSHOT_JS = `(() => {
  const kpis = [...document.querySelectorAll('.dashboard-page .kpi-card')].map((card) => {
    const icon = card.querySelector('.dash-icon');
    const label = card.querySelector('.kpi-label');
    return {
      text: (label ?? card).textContent.replace(/\\s+/g, ' ').trim(),
      hasIcon: Boolean(icon),
      hasSvg: Boolean(icon && icon.querySelector('svg')),
      bg: icon ? getComputedStyle(icon).backgroundColor : null,
      box: icon ? Math.round(icon.getBoundingClientRect().width) + 'x' + Math.round(icon.getBoundingClientRect().height) : null,
      visible: Boolean(icon && icon.getBoundingClientRect().width > 8 && icon.getBoundingClientRect().height > 8)
    };
  });
  const panels = [...document.querySelectorAll('.dashboard-page .panel')].map((panel) => {
    const title = panel.querySelector('.panel-title');
    const icon = title ? title.querySelector('.dash-icon') : null;
    return {
      title: title ? title.textContent.replace(/\\s+/g, ' ').trim() : (panel.querySelector('.panel-header h2')?.textContent.trim() ?? ''),
      hasIcon: Boolean(icon),
      hasSvg: Boolean(icon && icon.querySelector('svg')),
      colored: Boolean(icon && getComputedStyle(icon).color !== 'rgba(0, 0, 0, 0)')
    };
  });
  const completion = document.querySelector('.completion-badge .dash-icon');
  return { kpis, panels, completion: Boolean(completion) };
})()`;

function check(pageName, snap) {
  assert(snap.kpis.length === 4, `${pageName} KPI 卡片数量异常：${snap.kpis.length}`);
  const badKpi = snap.kpis.filter((k) => !k.hasIcon || !k.hasSvg || !k.visible);
  assert(badKpi.length === 0, `${pageName} KPI 卡片缺少可见图标：${JSON.stringify(badKpi)}`);
  const panelTitles = snap.panels.map((p) => p.title);
  const need = ["状态分布", "优先级分布", "类型分布", "负责人负载", "最近 14 天新建问题", "进行中的迭代"];
  const missing = need.filter((name) => !panelTitles.some((t) => t.includes(name)));
  assert(
    missing.length === 0,
    `${pageName} 面板标题缺少图标对应面板：${JSON.stringify(missing)}，实际 ${JSON.stringify(panelTitles)}`,
  );
  const badPanels = snap.panels.filter((p) => !p.hasIcon || !p.hasSvg);
  assert(badPanels.length === 0, `${pageName} 面板标题缺少图标：${JSON.stringify(badPanels)}`);
  assert(snap.completion, `${pageName} 完成率徽标缺少图标`);
  const distinct = new Set(snap.kpis.map((k) => k.bg));
  assert(distinct.size >= 3, `${pageName} KPI 图标底色未按语义区分：${JSON.stringify(snap.kpis.map((k) => k.bg))}`);
  return {
    kpi: snap.kpis.map((k) => `${k.text}(${k.box})`).join(" / "),
    panel: panelTitles.join(" / "),
    colors: distinct.size,
  };
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap194-${Date.now()}-${port}`);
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
        state: "e2e-ap-194",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-194&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // 2) 全局仪表盘
    await cdp.navigate(`${BASE}/dashboard`);
    await cdp.waitFor("document.querySelectorAll('.dashboard-page .kpi-card').length === 4", "全局仪表盘 KPI 卡片");
    await cdp.waitFor(
      "document.querySelectorAll('.dashboard-page .panel-title .dash-icon').length >= 6",
      "全局仪表盘面板图标",
    );
    const globalSnap = await cdp.eval(SNAPSHOT_JS);
    const globalInfo = check("全局仪表盘", globalSnap);
    const globalShot = await cdp.screenshot("global-dashboard-icons.png");
    record(
      "AP-194 全局仪表盘图标",
      `${globalInfo.kpi}；面板 ${globalInfo.panel}；${globalInfo.colors} 种语义底色，截图 ${globalShot}`,
    );

    // 3) 项目仪表盘（同一套图标）
    await cdp.navigate(`${BASE}/p/AP/dashboard`);
    await cdp.waitFor("document.querySelectorAll('.dashboard-page .kpi-card').length === 4", "项目仪表盘 KPI 卡片");
    await cdp.waitFor(
      "document.querySelectorAll('.dashboard-page .panel-title .dash-icon').length >= 6",
      "项目仪表盘面板图标",
    );
    const projectSnap = await cdp.eval(SNAPSHOT_JS);
    const projectInfo = check("项目仪表盘", projectSnap);
    const projectShot = await cdp.screenshot("project-dashboard-icons.png");
    record("AP-194 项目仪表盘图标", `${projectInfo.kpi}；完成率图标 ${projectSnap.completion}，截图 ${projectShot}`);

    // 4) 回归：KPI 卡片仍是可点击链接且图标不遮挡数字
    const linkState = await cdp.eval(`(() => {
      const cards = [...document.querySelectorAll('.dashboard-page .kpi-card')];
      return cards.map((c) => ({
        href: c.getAttribute('href'),
        number: c.querySelector('strong')?.textContent.trim(),
        iconSize: Math.round(c.querySelector('.dash-icon')?.getBoundingClientRect().width ?? 0)
      }));
    })()`);
    assert(
      linkState.every((c) => c.href && c.number && c.iconSize >= 24),
      `KPI 卡片链接/数字/图标尺寸异常：${JSON.stringify(linkState)}`,
    );
    const linkShot = await cdp.screenshot("kpi-links-regression.png");
    record(
      "AP-194 KPI 链接回归",
      `${linkState.map((c) => `${c.number}→${c.href.split("?")[0]}`).join(" / ")}，图标尺寸 ${linkState[0].iconSize}px，截图 ${linkShot}`,
    );

    console.log(`\nAP-194 自动 UI 测试通过（${results.length} 项）`);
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
