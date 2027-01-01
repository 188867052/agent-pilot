/** AP-278：issue 详情页去掉「key · 项目名」顶栏与卡片内项目徽标，返回按钮移到卡片左上角（标题上方）；描述框折叠开关只保留离中间更近的一个并改为图标按钮。 */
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
const ISSUE_KEY = process.env.E2E_ISSUE_KEY ?? "AP-273";
const PROJECT_NAME = process.env.E2E_PROJECT_NAME ?? "Agent Pilot";
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-278");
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

// 读取当前折叠开关的状态：只有一个、图标按钮、位于描述框上方还是下方。
const readToggle = `(() => {
  const collapse = document.querySelector('.issue-description-collapse');
  if (!collapse) return null;
  const buttons = Array.from(collapse.querySelectorAll('.description-collapse-toggle'));
  const view = collapse.querySelector('.issue-description-view');
  const toggle = buttons[0];
  if (!toggle || !view) return null;
  const children = Array.from(collapse.children);
  const body = collapse.querySelector('.issue-description-body');
  const bRect = body.getBoundingClientRect();
  const center = bRect.top + bRect.height / 2;
  return {
    count: buttons.length,
    text: (toggle.textContent || '').trim(),
    label: toggle.getAttribute('aria-label'),
    expanded: toggle.getAttribute('aria-expanded'),
    hasSvg: !!toggle.querySelector('svg'),
    pathD: toggle.querySelector('svg path')?.getAttribute('d') || '',
    ariaLabel: toggle.className,
    above: children.indexOf(toggle) < children.indexOf(view),
    bodyCenter: Math.round(center),
    viewportMid: Math.round(window.innerHeight / 2),
    collapsed: view.classList.contains('is-collapsed'),
    position: getComputedStyle(toggle).position,
    width: Math.round(toggle.getBoundingClientRect().width),
    height: Math.round(toggle.getBoundingClientRect().height),
    radius: getComputedStyle(toggle).borderRadius
  };
})()`;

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
      `--user-data-dir=${join(tmpdir(), `ap278-${Date.now()}`)}`,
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
        state: "e2e-ap278",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap278&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/issues/${ISSUE_KEY}`);
    await cdp.waitFor("!!document.querySelector('.issue-shell .issue-title-row')", "issue 详情卡片");
    await sleep(500);

    // 1) 去掉「key · 项目名」顶栏与卡片内项目徽标（红框标注的两个元素）
    const removed = await cdp.eval(`(() => {
      const topbar = document.querySelector('.issue-topbar');
      const keyline = document.querySelector('.issue-keyline');
      const page = document.querySelector('.issue-page');
      const shell = document.querySelector('.issue-shell');
      return {
        topbar: !!topbar,
        keyline: !!keyline,
        pageTopChildren: Array.from(page.children).map((el) => el.className),
        shellTopText: (shell.textContent.match(/${ISSUE_KEY}/g) || []).length,
        projectTextBeforeTitle: (() => {
          const title = document.querySelector('.issue-title-row');
          let found = false;
          const walker = document.createTreeWalker(shell, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if ((node.textContent || '').includes(${JSON.stringify(PROJECT_NAME)}) && title.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) { found = true; break; }
          }
          return found;
        })()
      };
    })()`);
    assert(!removed.topbar, "详情页仍存在顶部 .issue-topbar 栏");
    assert(!removed.keyline, "卡片内仍存在 .issue-keyline 项目徽标");
    assert(!removed.projectTextBeforeTitle, "标题上方仍出现项目名称文字");
    record(
      "去掉红框元素",
      `顶部「${ISSUE_KEY} · ${PROJECT_NAME}」栏与卡片内「${PROJECT_NAME}」徽标均已移除（.issue-topbar=${removed.topbar}，.issue-keyline=${removed.keyline}）`,
    );

    // 2) 返回按钮移到卡片左上角、标题上方
    const backPos = await cdp.eval(`(() => {
      const shell = document.querySelector('.issue-shell').getBoundingClientRect();
      const head = document.querySelector('.issue-head-top');
      const back = document.querySelector('.issue-back-button');
      const title = document.querySelector('.issue-title-row').getBoundingClientRect();
      const b = back.getBoundingClientRect();
      const tokenRow = document.querySelector('.issue-badges').getBoundingClientRect();
      return {
        text: back.textContent.trim(),
        inCard: !!back.closest('.issue-shell'),
        isFirstInHeadTop: head.firstElementChild === back,
        backTop: Math.round(b.top), backLeft: Math.round(b.left), backBottom: Math.round(b.bottom),
        shellTop: Math.round(shell.top), shellLeft: Math.round(shell.left),
        titleTop: Math.round(title.top),
        titleLeft: Math.round(title.left),
        badgesTop: Math.round(tokenRow.top),
        headText: head.textContent.replace(/\\s+/g, ' ').trim()
      };
    })()`);
    assert(backPos.text.includes("返回"), `返回按钮文案异常：${backPos.text}`);
    assert(backPos.inCard, "返回按钮不在卡片内");
    assert(backPos.isFirstInHeadTop, "返回按钮不是卡片顶部行第一个元素");
    assert(
      backPos.backTop >= backPos.shellTop - 1 && backPos.backTop <= backPos.shellTop + 24,
      `返回按钮未贴近卡片顶部：backTop=${backPos.backTop} shellTop=${backPos.shellTop}`,
    );
    assert(
      backPos.backLeft <= backPos.titleLeft + 1,
      `返回按钮未靠左：backLeft=${backPos.backLeft} titleLeft=${backPos.titleLeft}`,
    );
    assert(
      backPos.backBottom <= backPos.titleTop + 1,
      `返回按钮不在标题上方：backBottom=${backPos.backBottom} titleTop=${backPos.titleTop}`,
    );
    assert(
      !backPos.headText.includes(ISSUE_KEY) && !backPos.headText.includes(PROJECT_NAME),
      `卡片顶部行仍显示 key/项目名：${backPos.headText}`,
    );
    record(
      "返回按钮位置",
      `「${backPos.text}」位于卡片左上角（x=${backPos.backLeft} 距卡片左边 ${backPos.backLeft - backPos.shellLeft}px，y=${backPos.backTop} 距卡片顶 ${backPos.backTop - backPos.shellTop}px），在标题上方 ${backPos.titleTop - backPos.backBottom}px 处，卡片顶部行文案为「${backPos.headText}」`,
    );
    await cdp.screenshot("01-issue-head-back-button-top-left.png");

    // 3) 折叠开关：只有一个、图标按钮、按离视口中间更近的一侧摆放
    await cdp.waitFor(readToggle, "折叠开关渲染");
    const t1 = await cdp.eval(readToggle);
    assert(t1.count === 1, `页面同时出现 ${t1.count} 个折叠开关`);
    assert(t1.text === "", `折叠开关仍包含文字：${t1.text}`);
    assert(t1.hasSvg, "折叠开关不是图标按钮");
    assert(
      t1.label === "展开全部" && t1.expanded === "false" && t1.collapsed === true,
      `折叠初始态异常：${JSON.stringify(t1)}`,
    );
    const expectBelow1 = t1.bodyCenter <= t1.viewportMid;
    assert(
      t1.above === !expectBelow1,
      `开关位置不符合「离中间更近」：bodyCenter=${t1.bodyCenter} viewportMid=${t1.viewportMid} above=${t1.above}`,
    );
    assert(t1.width <= 32 && t1.height <= 32, `图标按钮尺寸异常：${t1.width}x${t1.height}`);
    record(
      "折叠开关（默认视口）",
      `仅 1 个图标按钮（无文字，svg 图标，${t1.width}x${t1.height} 圆形，aria-label=${t1.label}），描述框中心 y=${t1.bodyCenter} ${expectBelow1 ? "≤" : ">"} 视口中线 ${t1.viewportMid}，开关位于描述框${t1.above ? "上方" : "下方"}（离中线更近的一侧）`,
    );

    // 展开 / 收起：按钮仍在原侧、图标方向与名称切换
    const clickToggle = "document.querySelector('.description-collapse-toggle').click(); true";
    await cdp.eval(clickToggle);
    await sleep(400);
    const t2 = await cdp.eval(readToggle);
    assert(
      t2.count === 1 && t2.collapsed === false && t2.label === "收起" && t2.expanded === "true",
      `展开后状态异常：${JSON.stringify(t2)}`,
    );
    assert(t2.pathD !== t1.pathD, "展开后图标未切换");
    await cdp.screenshot("02-description-expanded-icon-up.png");
    await cdp.eval(clickToggle);
    await sleep(400);
    const t3 = await cdp.eval(readToggle);
    assert(
      t3.count === 1 && t3.collapsed === true && t3.label === "展开全部" && t3.pathD === t1.pathD,
      `收起后状态异常：${JSON.stringify(t3)}`,
    );
    record(
      "展开 / 收起",
      `点击图标按钮展开（data-collapsed=false，aria-label=收起，箭头翻转 ${t1.pathD} → ${t2.pathD}），再次点击收起恢复；全程只有 1 个开关`,
    );
    await cdp.screenshot("03-description-collapsed-icon-down.png");

    // 4) 视口变矮（描述框落到下半屏）→ 唯一开关自动改到描述框上方
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 420,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(500);
    const t4 = await cdp.eval(readToggle);
    const expectBelow4 = t4.bodyCenter <= t4.viewportMid;
    assert(!expectBelow4, `缩小视口后描述框中心应在下半屏：center=${t4.bodyCenter} mid=${t4.viewportMid}`);
    assert(t4.count === 1 && t4.above === true, `描述框落到下半屏后开关未切到上方：${JSON.stringify(t4)}`);
    record(
      "响应视口位置",
      `视口高度缩到 420 后描述框中心 y=${t4.bodyCenter} > 中线 ${t4.viewportMid}，唯一开关切换到描述框上方（above=${t4.above}），数量仍为 ${t4.count}`,
    );
    await cdp.screenshot("04-small-viewport-toggle-above.png");
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await sleep(400);

    // 5) 返回按钮可用：回到项目看板
    await cdp.eval("document.querySelector('.issue-back-button').click()");
    await cdp.waitFor("location.pathname.endsWith('/board')", "点击返回回到看板");
    const afterBack = await cdp.eval("location.pathname");
    record("返回按钮跳转", `点击「← 返回」跳到 ${afterBack}`);

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-278 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close();
    chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
