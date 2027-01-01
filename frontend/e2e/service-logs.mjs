import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = process.env.E2E_BASE ?? "https://117.62.207.234:8482";
const evidence = process.env.E2E_EVIDENCE_DIR ?? join(tmpdir(), "ap245-evidence");
const port = 10100 + Math.floor(Math.random() * 500);
const chrome = spawn(
  process.env.E2E_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(tmpdir(), `ap245-chrome-${port}`)}`,
    "--headless=new",
    "--no-first-run",
    "--window-size=1440,1000",
    "about:blank",
  ],
  { stdio: "ignore" },
);
const pause = () => new Promise((r) => setTimeout(r, 200));
let ws;
const pending = new Map();
let id = 0;
async function send(method, params = {}) {
  const n = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(n);
      reject(new Error(`${method} timeout`));
    }, 20000);
    pending.set(n, (m) => {
      clearTimeout(timer);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function until(expression) {
  for (let i = 0; i < 100; i++) {
    try {
      if (await evaluate(expression)) return;
    } catch {}
    await pause();
  }
  console.log(await evaluate("({url:location.href,title:document.title,text:document.body.innerText.slice(0,1800)})"));
  throw new Error(`Condition failed: ${expression}`);
}
async function click(selector) {
  const point = await evaluate(
    `(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`,
  );
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
try {
  let targets;
  for (let i = 0; i < 60; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      break;
    } catch {
      await pause();
    }
  }
  ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.addEventListener("open", r, { once: true });
    ws.addEventListener("error", j, { once: true });
  });
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${base}/settings?tab=services` });
  await until("!!(document.querySelector('input[type=password]') || document.querySelector('.service-log-list'))");
  if (await evaluate("!!document.querySelector('input[type=password]')")) {
    await click("input[type=email]");
    await send("Input.insertText", { text: process.env.E2E_EMAIL ?? "agent@sso.com" });
    await click("input[type=password]");
    await send("Input.insertText", { text: process.env.E2E_PASSWORD ?? "123" });
    await click("form button");
  }
  await until("!!document.querySelector('.service-log-list')");
  for (const width of [1440, 768]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(
      `(() => { const e=document.querySelector('.service-log-list'),s=getComputedStyle(e); return {count:e.children.length,maxHeight:s.maxHeight,overflowY:s.overflowY,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,pageWidth:document.documentElement.scrollWidth,viewport:innerWidth}; })()`,
    );
    console.log(JSON.stringify({ width, ...result }));
    assert(result.count > 0, "运行日志必须存在");
    assert.equal(result.maxHeight, "none", "日志列表不应限制高度");
    assert.equal(result.overflowY, "visible", "日志列表不应内部滚动或裁剪");
    assert(result.scrollHeight <= result.clientHeight + 1, "日志必须全部自然展开");
    assert(result.pageWidth <= width + 1, "页面不应横向溢出");
    mkdirSync(evidence, { recursive: true });
    const layout = await send("Page.getLayoutMetrics");
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height: Math.ceil(layout.cssContentSize.height), scale: 1 },
    });
    writeFileSync(join(evidence, `service-logs-${width}.png`), Buffer.from(shot.data, "base64"));
  }
  console.log("PASS AP-245：SSO 登录，桌面与窄屏日志自然展开，无内部滚动、裁剪及横向溢出");
} finally {
  ws?.close();
  chrome.kill();
}
