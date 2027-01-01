/**
 * AP-174 自动 UI 端到端测试：issue 详情页没有「返回 / 保存修改」按钮，字段编辑完离开焦点即自动保存。
 *
 * 运行：node e2e/issue-autosave.mjs（`npm run test:e2e` 会依次跑其他脚本与本脚本）
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → 新建一条临时 AP issue → 打开详情页 →
 * 断言底部操作栏已移除 → 依次改标题 / 优先级 / 类型 / 负责人 / 故事点 / 截止日期 / 自动执行 / 描述，
 * 不做任何「保存」点击，逐个字段失焦后用 API 校验已落库 → 截图存 artifacts/ui-evidence/AP-174/ →
 * 删除临时 issue。临时 issue 标题带 `[E2E]` 前缀，测试结束会清理。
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
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/AP-174");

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

/** 在页面内用 localStorage 中的 token 调 API（同一登录态）。 */
async function api(cdp, method, path, body) {
  const expression = `(async () => {
    const token = localStorage.getItem('jl_token');
    const res = await fetch(${JSON.stringify(path)}, {
      method: ${JSON.stringify(method)},
      headers: { Authorization: 'Bearer ' + token${body === undefined ? "" : ", 'Content-Type': 'application/json'"} },
      ${body === undefined ? "" : `body: JSON.stringify(${JSON.stringify(body)}),`}
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  })()`;
  return cdp.eval(expression);
}

async function waitIssue(cdp, id, predicate, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await api(cdp, "GET", `/api/issues/${id}`);
    last = res.body;
    if (res.status === 200 && predicate(res.body)) return res.body;
    await sleep(300);
  }
  throw new Error(`等待字段落库超时：${label}，最后响应 ${JSON.stringify(last)?.slice(0, 400)}`);
}

const nativeSet = `(el, value) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}`;

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 150);
  const profileDir = join(tmpdir(), `jira-e2e-ap174-${Date.now()}-${port}`);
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
  let tempIssueId = null;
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
        state: "e2e-ap-174",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap-174&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // 2) 新建临时 issue（测试结束后删除）
    const created = await api(cdp, "POST", "/api/projects/AP/issues", {
      title: "[E2E] AP-174 详情页自动保存校验",
      description: "<p>AP-174 自动保存初始描述</p>",
      type: "Task",
      priority: "Medium",
    });
    assert(created.status === 200 || created.status === 201, `创建临时 issue 失败：${created.status}`);
    tempIssueId = created.body.id;
    const tempKey = created.body.key;
    record("准备临时 issue", `${tempKey}（id=${tempIssueId}）`);

    // 3) 打开详情页，断言底部操作栏已移除
    await cdp.navigate(`${BASE}/p/issues/${tempKey}`);
    await cdp.waitFor("!!document.querySelector('input.issue-title')", "详情页标题输入框");
    const layout = await cdp.eval(`(() => {
      const labels = [...document.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
      return {
        hasActionsFooter: !!document.querySelector('.issue-actions'),
        hasSaveButton: labels.includes('保存修改'),
        hasFooterBack: labels.includes('返回'),
        hasTopBack: labels.some((t) => t.startsWith('← 返回')),
        floatComment: !!document.querySelector('.float-comment-button'),
      };
    })()`);
    assert(!layout.hasActionsFooter, "详情页仍存在 .issue-actions 底部操作栏");
    assert(!layout.hasSaveButton, "详情页仍存在「保存修改」按钮");
    assert(!layout.hasFooterBack, "详情页仍存在底部「返回」按钮");
    assert(layout.hasTopBack, "顶部 ← 返回 导航按钮丢失");
    assert(layout.floatComment, "悬浮「发表评论」按钮丢失");
    record(
      "底部「返回 / 保存修改」操作栏已移除",
      "无 .issue-actions、无 保存修改 / 返回 按钮；顶部 ← 返回 与悬浮评论按钮保留",
    );

    // 4) 标题：改值 + 失焦即保存（模拟真实操作：输入与失焦分两步，中间让 React 完成一次渲染）
    await cdp.eval(`(() => {
      const input = document.querySelector('input.issue-title');
      input.focus();
      (${nativeSet})(input, 'AP-174 自动保存后的标题');
      return input.value;
    })()`);
    await sleep(200);
    // headless 下页面未必持有系统焦点，直接派发与真实失焦等价的 focusout（React onBlur 监听它）。
    await cdp.eval(`(() => {
      document.querySelector('input.issue-title').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      return true;
    })()`);
    await waitIssue(cdp, tempIssueId, (issue) => issue.title === "AP-174 自动保存后的标题", "标题");
    record("标题失焦自动保存", "未点击任何保存按钮，PUT 后标题已落库");

    // 5) 优先级 select：change 即保存
    const priority = await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('aside select')].find((s) => [...s.options].some((o) => o.value === 'Low'));
      if (!el) return null;
      (${nativeSet})(el, 'High');
      return el.value;
    })()`);
    assert(priority === "High", `优先级下拉未切到 High：${priority}`);
    await waitIssue(cdp, tempIssueId, (issue) => issue.priority === "High", "优先级");
    record("优先级切换自动保存", "Medium → High 已落库");

    // 6) 类型 select
    const typeChanged = await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('aside select')].find((s) => [...s.options].some((o) => o.value === 'Bug'));
      if (!el) return null;
      (${nativeSet})(el, 'Bug');
      return el.value;
    })()`);
    assert(typeChanged === "Bug", `类型下拉未切到 Bug：${typeChanged}`);
    await waitIssue(cdp, tempIssueId, (issue) => issue.type === "Bug", "类型");
    record("类型切换自动保存", "Task → Bug 已落库");

    // 7) 负责人 select：选一位真实成员
    const assigneeId = await cdp.eval(`(() => {
      const el = document.querySelector('select[aria-label="负责人"]');
      const option = [...el.options].find((o) => o.value !== '');
      if (!option) return null;
      (${nativeSet})(el, option.value);
      return option.value;
    })()`);
    if (assigneeId) {
      await waitIssue(cdp, tempIssueId, (issue) => String(issue.assignee?.id ?? "") === String(assigneeId), "负责人");
      record("负责人切换自动保存", `assigneeId=${assigneeId} 已落库`);
    } else {
      console.log("[SKIP] 负责人下拉没有可选成员");
    }

    // 8) 故事点：输入后失焦保存
    await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('aside input')].find((i) => i.type === 'number');
      el.focus();
      (${nativeSet})(el, '5');
      return el.value;
    })()`);
    await sleep(200);
    await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('aside input')].find((i) => i.type === 'number');
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      return true;
    })()`);
    await waitIssue(cdp, tempIssueId, (issue) => issue.storyPoints === 5, "故事点");
    record("故事点失焦自动保存", "storyPoints=5 已落库");

    // 9) 截止日期：选定即保存
    await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('aside input')].find((i) => i.type === 'date');
      (${nativeSet})(el, '2026-12-31');
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value;
    })()`);
    await waitIssue(cdp, tempIssueId, (issue) => String(issue.dueDate ?? "").startsWith("2026-12-31"), "截止日期");
    record("截止日期变更自动保存", "dueDate=2026-12-31 已落库");

    // 10) 自动执行 checkbox：点击即保存
    const beforeAuto = (await api(cdp, "GET", `/api/issues/${tempIssueId}`)).body.autoExecute;
    await cdp.eval(`(() => { document.querySelector('input[type="checkbox"]').click(); return true; })()`);
    await waitIssue(cdp, tempIssueId, (issue) => issue.autoExecute === !beforeAuto, "自动执行");
    record("自动执行勾选自动保存", `autoExecute ${beforeAuto} → ${!beforeAuto} 已落库`);

    // 11) 描述：点「编辑」→ 输入 → 焦点移出编辑器即保存（无需点任何保存按钮）
    await cdp.eval(`(() => {
      const edit = [...document.querySelectorAll('.section-heading button')].find((b) => b.textContent.trim() === '编辑');
      edit.click();
      return true;
    })()`);
    await cdp.waitFor(
      "!!document.querySelector('.description-editor-wrap [contenteditable=\"true\"]')",
      "描述编辑器出现",
    );
    const descButtons = await cdp.eval(`(() => ({
      hasSave: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '保存'),
      hasFinish: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '完成'),
    }))()`);
    assert(!descButtons.hasSave, "描述编辑区仍有「保存」按钮");
    assert(descButtons.hasFinish, "描述编辑区缺少「完成」按钮");
    await cdp.eval(`(() => {
      const editable = document.querySelector('.description-editor-wrap [contenteditable="true"]');
      editable.focus();
      return true;
    })()`);
    await cdp.send("Input.insertText", { text: "AP-174 失焦自动保存补充说明" });
    await sleep(300);
    // 点击页面其他区域（标题区），焦点移出编辑器触发 blur
    await cdp.eval(`(() => {
      document.querySelector('.description-editor-wrap [contenteditable="true"]').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.querySelector('.issue-badges') }));
      return true;
    })()`);
    await waitIssue(
      cdp,
      tempIssueId,
      (issue) => String(issue.description ?? "").includes("AP-174 失焦自动保存补充说明"),
      "描述",
    );
    record("描述离开编辑器自动保存", "描述输入后焦点移出即落库，没有点击保存按钮");

    // 12) 截图（页面停留在详情页，展示编辑后的字段）
    await cdp.eval(`(() => { window.scrollTo(0, 0); return true; })()`);
    await sleep(400);
    const shot = await cdp.screenshot("issue-autosave.png");
    record("AP-174 截图", `详情页自动保存后截图 ${shot}`);

    // 13) 清理临时 issue
    const removed = await api(cdp, "DELETE", `/api/issues/${tempIssueId}`);
    assert(removed.status === 200 || removed.status === 204, `删除临时 issue 失败：${removed.status}`);
    tempIssueId = null;
    record("清理临时 issue", "临时 [E2E] issue 已删除");

    console.log(`\nAP-174 自动 UI 测试通过（${results.length} 项）`);
  } finally {
    if (tempIssueId) {
      try {
        await api(cdp, "DELETE", `/api/issues/${tempIssueId}`);
      } catch {
        // 忽略清理异常
      }
    }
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
