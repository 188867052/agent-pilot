/**
 * AP-157 自动 UI 端到端测试：从看板「最近访问」进入 issue 后，详情页屏幕最上方仍显示最近访问下拉。
 * 运行：node e2e/issue-recent-menu.mjs
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const BASE = (process.env.E2E_BASE ?? "http://agentpilot.ink").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "http://agentpilot.ink:8083").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const ISSUE_KEY = process.env.E2E_ISSUE_KEY ?? "AP-157";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-157");
const chromePath = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
]
  .filter(Boolean)
  .find((candidate) => existsSync(candidate));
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
  const response = await fetch(url);
  assert(response.ok, `${url} 返回 ${response.status}`);
  return response.json();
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
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        this.pending.get(message.id)(message);
        this.pending.delete(message.id);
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
    const id = ++this.id;
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`${method} 超时（20s）`));
      }, 20000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) rejectSend(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else resolveSend(message);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const response = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.result?.exceptionDetails) {
      throw new Error(`页面脚本异常：${JSON.stringify(response.result.exceptionDetails)}`);
    }
    return response.result?.result?.value;
  }
  async waitFor(expression, label, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {
        // 页面切换中，继续等待。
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
  const profileDir = join(tmpdir(), `jira-e2e-ap157-${Date.now()}-${port}`);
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
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "jira",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap-157",
        next: `/p/issues/${ISSUE_KEY}`,
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    assert(ticket, "SSO 登录未返回 ticket");
    await cdp.navigate(
      `${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-157&next=${encodeURIComponent(`/p/issues/${ISSUE_KEY}`)}`,
    );
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // AP-157: 与管理员期望图一致，隐藏居中状态统计，核对顶部导航与项目页布局一致
    await cdp.eval("localStorage.setItem('jl:nav-visibility', JSON.stringify({'global:stats': false}))");

    await cdp.navigate(`${BASE}/p/issues/${ISSUE_KEY}`);
    await cdp.waitFor(
      `location.pathname === '/p/issues/${ISSUE_KEY}'
      && JSON.parse(localStorage.getItem('jl:recent-issues') ?? '[]').some((item) => item.key === '${ISSUE_KEY}')`,
      "详情访问记录",
    );
    record("访问记录", `${ISSUE_KEY} 已写入最近访问`);

    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor(
      `document.querySelector('.app-header .project-tabs .recent-issues-menu .recent-issues-trigger')
      && document.querySelectorAll('.board-page, .board, [class*="board"]').length > 0`,
      "看板顶部最近访问入口",
    );
    await cdp.eval(
      "document.querySelector('.app-header .project-tabs .recent-issues-menu .recent-issues-trigger').click()",
    );
    await cdp.waitFor(
      "document.querySelector('.app-header .project-tabs .recent-issues-menu .recent-issues-trigger')?.getAttribute('aria-expanded') === 'true'",
      "看板最近访问下拉展开",
    );
    const boardLinks = await cdp.eval(
      "[...document.querySelectorAll('.app-header .recent-issues-dropdown a')].map((link) => link.getAttribute('href'))",
    );
    assert(
      boardLinks.includes(`/p/issues/${ISSUE_KEY}`),
      `看板最近访问下拉缺少 ${ISSUE_KEY}：${JSON.stringify(boardLinks)}`,
    );
    await cdp.eval(
      `document.querySelector('.app-header .recent-issues-dropdown a[href="/p/issues/${ISSUE_KEY}"]').click()`,
    );
    await cdp.waitFor(
      `location.pathname === '/p/issues/${ISSUE_KEY}'
      && !!document.querySelector('.app-header .issue-project-tabs > .recent-issues-menu .recent-issues-trigger')
      && !!document.querySelector('.issue-shell .issue-title')`,
      "从看板进入详情页并加载完成",
    );
    const layout = await cdp.eval(`(() => {
      const header = document.querySelector('.app-header');
      const nav = document.querySelector('.issue-project-tabs');
      const trigger = nav?.querySelector('.recent-issues-trigger');
      const settings = [...(nav?.querySelectorAll('a.tab') ?? [])].find((a) => a.textContent.trim() === '设置');
      const readme = [...(nav?.querySelectorAll('a.tab') ?? [])].find((a) => a.textContent.trim() === '关于');
      const stats = nav?.querySelector('.global-stats');
      const headerRect = header?.getBoundingClientRect();
      const navRect = nav?.getBoundingClientRect();
      const rect = trigger?.getBoundingClientRect();
      const readmeRect = readme?.getBoundingClientRect();
      return {
        headerTop: headerRect?.top,
        triggerTop: rect?.top,
        triggerBottom: rect?.bottom,
        triggerLeft: rect?.left,
        triggerRight: rect?.right,
        headerBottom: headerRect?.bottom,
        headerRight: headerRect?.right,
        navLeft: navRect?.left,
        navRight: navRect?.right,
        navParentIsHeader: nav?.parentElement === header,
        navAfterCrumb: navRect && header?.querySelector('.app-header-left') ? navRect.left >= header.querySelector('.app-header-left').getBoundingClientRect().right : false,
        navClientWidth: nav?.clientWidth,
        navScrollWidth: nav?.scrollWidth,
        isInNavAfterSettings: !!(nav?.contains(trigger) && settings?.nextElementSibling?.contains(trigger)),
        beforeReadme: !!rect && !!readmeRect && rect.right <= readmeRect.left + 1,
        // 本用例按管理员截图配置关闭了居中统计（global:stats=false），此时统计块不应渲染；若可见则必须内联在 README 之后
        statsAfterReadme: !stats || (!!readmeRect && nav?.lastElementChild === stats && stats.getBoundingClientRect().left >= readmeRect.right - 1),
        readmeStillRendered: !!readme,
        tabLabels: [...(nav?.querySelectorAll('a.tab') ?? [])].map((a) => a.textContent.trim()),
        noHScroll: document.documentElement.scrollWidth <= innerWidth + 1
      };
    })()`);
    assert(
      layout.headerTop === 0 &&
        layout.triggerTop >= 0 &&
        layout.triggerBottom <= layout.headerBottom &&
        layout.isInNavAfterSettings,
      `最近访问不在详情页屏幕最上方「设置」右侧：${JSON.stringify(layout)}`,
    );
    assert(
      layout.navParentIsHeader &&
        layout.navAfterCrumb &&
        layout.readmeStillRendered &&
        layout.beforeReadme &&
        layout.statsAfterReadme &&
        layout.tabLabels.join(",") === "看板,列表,Backlog,仪表盘,成员,设置,关于" &&
        layout.triggerLeft >= layout.navLeft &&
        layout.triggerRight <= layout.navRight &&
        layout.navScrollWidth <= layout.navClientWidth &&
        layout.noHScroll,
      `详情页顶部导航未与项目页一致（紧跟面包屑、看板→最近访问→README 完整可见、统计内联在尾部）：${JSON.stringify(layout)}`,
    );
    record(
      "详情页顶部导航",
      `看板 → 最近访问 → README → 状态统计 紧跟面包屑完整显示在顶部栏内，最近访问位于「设置」右侧，top=${layout.triggerTop}px，headerBottom=${layout.headerBottom}px`,
    );

    await cdp.eval(
      "document.querySelector('.app-header .issue-project-tabs > .recent-issues-menu .recent-issues-trigger').click()",
    );
    await cdp.waitFor(
      `!!document.querySelector('.app-header .issue-project-tabs .recent-issues-dropdown a[href="/p/issues/${ISSUE_KEY}"]')`,
      "详情页最近访问下拉",
    );
    const dropdown = await cdp.eval(`(() => {
      const trigger = document.querySelector('.app-header .issue-project-tabs > .recent-issues-menu .recent-issues-trigger');
      const panel = document.querySelector('.app-header .issue-project-tabs .recent-issues-panel');
      const rect = panel?.getBoundingClientRect();
      const center = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(rect.height / 2, 20)) : null;
      return {
        expanded: trigger?.getAttribute('aria-expanded'),
        links: [...(panel?.querySelectorAll('a') ?? [])].map((link) => link.getAttribute('href')),
        panelVisible: !!rect && rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight
          && rect.right <= innerWidth && !!center?.closest('.recent-issues-panel'),
        panel: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } : null
      };
    })()`);
    assert(
      dropdown.expanded === "true" && dropdown.links.includes(`/p/issues/${ISSUE_KEY}`) && dropdown.panelVisible,
      `详情页下拉内容或可见性异常：${JSON.stringify(dropdown)}`,
    );
    await sleep(300);
    const screenshot = await cdp.screenshot("issue-detail-recent-menu.png");
    record("详情页下拉", `下拉已展开并包含 ${ISSUE_KEY}，截图 ${screenshot}`);

    console.log(`\nAP-157 自动 UI 测试通过（${results.length} 项）`);
  } finally {
    try {
      cdp?.close();
    } catch {
      // 忽略关闭异常。
    }
    chrome.kill("SIGKILL");
    await sleep(500);
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    } catch {
      // Windows 上浏览器进程可能短暂占用 profile 文件，忽略清理失败。
    }
  }
}

main().catch((error) => {
  console.error(`[FAIL] ${error.message}`);
  process.exitCode = 1;
});
