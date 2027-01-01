/**
 * TANKBATTLE-30 自动 UI 端到端测试：项目设置页可改「项目标识」，保存后 URL 与 issue 编号同步切换。
 *
 * 运行：node e2e/project-key-rename.mjs
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *   E2E_OLD_KEY（默认 TANKBATTLE）/ E2E_NEW_KEY（默认 TB）
 *
 * 覆盖路径：SSO 登录 → 打开 /p/<旧标识>/settings → 修改项目标识 → 保存 →
 * 断言跳转到 /p/<新标识>/settings、面包屑与输入框显示新标识、issue 编号前缀变为「新标识-序号」、
 * 旧地址提示项目不存在 → 截图存 artifacts/ui-evidence/TANKBATTLE-30/。
 * 幂等：若旧项目已不存在而新标识已生效，则只做校验，不会报错。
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
const OLD_KEY = process.env.E2E_OLD_KEY ?? "TANKBATTLE";
const NEW_KEY = process.env.E2E_NEW_KEY ?? "TB";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/TANKBATTLE-30");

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
  const profileDir = join(tmpdir(), `jira-e2e-tb30-${Date.now()}-${port}`);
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
        state: "e2e-tb30",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-tb30&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    console.log(`[PASS] SSO 登录：账号 ${EMAIL} 建立登录态`);

    const projectKeys = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const res = await fetch('/api/projects', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('projects api ' + res.status);
      return (await res.json()).map((item) => item.key);
    })()`);

    const alreadyRenamed = !projectKeys.includes(OLD_KEY) && projectKeys.includes(NEW_KEY);
    assert(
      alreadyRenamed || projectKeys.includes(OLD_KEY),
      `项目 ${OLD_KEY} 与 ${NEW_KEY} 都不存在，无法校验：${projectKeys.join(",")}`,
    );

    if (!alreadyRenamed) {
      // 2) 打开设置页，确认「项目标识」可编辑
      await cdp.navigate(`${BASE}/p/${OLD_KEY}/settings`);
      await cdp.waitFor("!!document.querySelector('.form-grid .field input')", "设置页渲染");
      const keyInput = await cdp.eval(`(() => {
        const input = document.querySelector('.form-grid .field input');
        return { value: input.value, readOnly: input.readOnly };
      })()`);
      assert(keyInput.value === OLD_KEY, `设置页项目标识显示 ${keyInput.value}，期望 ${OLD_KEY}`);
      assert(keyInput.readOnly === false, "项目标识输入框仍为只读，管理员无法修改");
      const beforeShot = await cdp.screenshot("00-before-rename.png");
      console.log(`[PASS] 设置页项目标识可编辑：${keyInput.value}，截图 ${beforeShot}`);

      // 3) 改成新标识并保存（走 React 受控输入，必须触发原生 input 事件）
      await cdp.eval(`(() => {
        const input = document.querySelector('.form-grid .field input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(NEW_KEY)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await sleep(300);
      await cdp.eval(`(() => {
        const form = document.querySelector('.form-grid').closest('form');
        form.querySelector('button[type=submit]').click();
        return true;
      })()`);

      // 4) 保存后应跳到新 key 的 URL，且页面显示新标识
      await cdp.waitFor(`location.pathname === '/p/${NEW_KEY}/settings'`, "跳转到新项目标识地址", 25000);
      await cdp.waitFor(
        `document.querySelectorAll('.project-crumb .project-key').length === 1
          && document.querySelector('.project-crumb .project-key').textContent.trim() === '${NEW_KEY}'`,
        "面包屑显示新标识",
        15000,
      );
      const savedValue = await cdp.eval(`document.querySelector('.form-grid .field input').value`);
      assert(savedValue === NEW_KEY, `保存后输入框仍显示 ${savedValue}`);
      const afterShot = await cdp.screenshot("01-after-rename.png");
      console.log(`[PASS] 保存后跳转 /p/${NEW_KEY}/settings，面包屑与输入框均为 ${NEW_KEY}，截图 ${afterShot}`);
    } else {
      await cdp.navigate(`${BASE}/p/${NEW_KEY}/settings`);
      await cdp.waitFor("!!document.querySelector('.form-grid .field input')", "设置页渲染");
      const verifiedShot = await cdp.screenshot("01-after-rename.png");
      console.log(`[PASS] 项目标识已是 ${NEW_KEY}（幂等复跑），截图 ${verifiedShot}`);
    }

    // 5) issue 编号前缀跟随新标识
    const issueKeys = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const res = await fetch('/api/projects/${NEW_KEY}/issues', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('issues api ' + res.status);
      return (await res.json()).map((item) => item.key);
    })()`);
    assert(issueKeys.length > 0, `项目 ${NEW_KEY} 下没有 issue，无法校验编号前缀`);
    assert(
      issueKeys.every((key) => key.startsWith(`${NEW_KEY}-`)),
      `issue 编号未跟随新标识：${issueKeys.slice(0, 5).join(",")}`,
    );
    await cdp.navigate(`${BASE}/p/${NEW_KEY}/list`);
    await cdp.waitFor("document.querySelectorAll('.issue-key, .project-key').length > 0", "列表页渲染");
    await sleep(400);
    const listShot = await cdp.screenshot("02-issue-keys.png");
    console.log(`[PASS] issue 编号全部为 ${NEW_KEY}-*（${issueKeys.length} 条），截图 ${listShot}`);

    // 6) 旧标识地址应提示项目不存在
    await cdp.navigate(`${BASE}/p/${OLD_KEY}/settings`);
    if (OLD_KEY !== NEW_KEY) {
      await cdp.waitFor(
        `document.body.innerText.includes('无法打开项目 ${OLD_KEY}')`,
        "旧标识地址提示项目不存在",
        20000,
      );
      const oldShot = await cdp.screenshot("03-old-key-gone.png");
      console.log(`[PASS] 旧地址 /p/${OLD_KEY}/settings 提示无法打开项目，截图 ${oldShot}`);
    }

    console.log(`\nTANKBATTLE-30 自动 UI 测试通过`);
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
