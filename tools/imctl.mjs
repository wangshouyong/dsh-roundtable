#!/usr/bin/env node
/**
 * imctl —— 「专家团队」(dsh-im) 插件的控制工具。
 *
 * 读：走宿主插件 HTTP API（无需鉴权）——groups / messages / metrics / summary。
 * 写：走 CDP 驱动真实界面——send / click / ui / eval。
 *
 * 为什么写操作走 CDP 而不是加一个 API：
 *   插件界面是流式渲染的，API 只能拿到最终字符串，消息会"蹦"出来；
 *   CDP 驱动的是真实界面，流式、状态一致、不需要改架构。
 *
 * 用法：
 *   node imctl.mjs groups
 *   node imctl.mjs messages 新群 5
 *   node imctl.mjs metrics 新群
 *   node imctl.mjs summary 新群
 *   node imctl.mjs ui
 *   node imctl.mjs send 新群 "你们读一下 probe-notes.ts，然后给结论"
 *   node imctl.mjs click 汇总交班
 *   node imctl.mjs eval "document.title"
 *
 * 通用参数：--base http://127.0.0.1:<port>   --cdp http://127.0.0.1:9222   --json
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const flags = new Map()
const positional = []
for (let i = 0; i < args.length; i += 1) {
  const a = args[i]
  if (a.startsWith('--')) {
    const key = a.slice(2)
    const next = args[i + 1]
    if (next && !next.startsWith('--')) { flags.set(key, next); i += 1 } else flags.set(key, true)
  } else positional.push(a)
}
const cmd = positional.shift() ?? 'help'
const asJson = flags.has('json')
const fail = (msg) => { console.error('[imctl] ' + msg); process.exit(1) }

// ---------------------------------------------------------------- HTTP 读
async function detectBase() {
  if (flags.get('base')) return String(flags.get('base')).replace(/\/+$/, '')
  const ports = new Set()
  try {
    const pids = execFileSync('powershell', ['-NoProfile', '-Command',
      "(Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue).Id -join ','"], { encoding: 'utf8' }).trim()
    if (pids) {
      const out = execFileSync('powershell', ['-NoProfile', '-Command',
        `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { ${pids.split(',').map((id) => '$_.OwningProcess -eq ' + Number(id)).join(' -or ')} } | Select-Object -ExpandProperty LocalPort`],
      { encoding: 'utf8' }).trim()
      for (const line of out.split(/\s+/)) {
        const n = Number(line)
        if (Number.isFinite(n) && n > 1024 && n < 65536) ports.add(n)
      }
    }
  } catch { /* 探测失败就走默认 */ }
  for (const port of ports) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/im/models`, { signal: AbortSignal.timeout(800) })
      if (res.ok) return `http://127.0.0.1:${port}`
    } catch { /* 下一个 */ }
  }
  fail('找不到插件端口，用 --base http://127.0.0.1:<port> 指定')
}

const api = async (base, path) => {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(60000) })
  if (!res.ok) fail(`${path} -> HTTP ${res.status}`)
  const text = await res.text()
  try { return JSON.parse(text) } catch { return text }
}

const loadState = (base) => api(base, '/api/im/state')

function findThread(state, needle) {
  const list = state.threads ?? []
  return list.find((t) => t.id === needle)
    ?? list.find((t) => (t.title ?? '').trim() === needle)
    ?? list.find((t) => (t.title ?? '').includes(needle))
    ?? fail(`找不到会话：${needle}。现有：${list.map((t) => t.title).join(' / ')}`)
}

const groupDir = (thread) => join(thread.projectRoot ?? '', '.dsh-im', 'groups', thread.id)
const summaryPath = (thread) => join(thread.projectRoot ?? '', '.dsh-im', thread.id, '本轮汇总.md')

// ---------------------------------------------------------------- CDP 写
let cdpSeq = 0
let cdpSocket

async function cdpConnect() {
  const cdpBase = String(flags.get('cdp') ?? 'http://127.0.0.1:9222').replace(/\/+$/, '')
  let list
  try {
    list = await (await fetch(cdpBase + '/json/list', { signal: AbortSignal.timeout(1500) })).json()
  } catch {
    fail('连不上 CDP。DSH 必须用 --remote-debugging-port=9222 启动（见 analysis/restart-dsh-cdp.cmd）。')
  }
  const page = list.find((t) => t.type === 'page' && !/Host/i.test(t.title ?? ''))
    ?? list.find((t) => t.type === 'page')
  if (!page) fail('CDP 里没有可用的页面目标。')
  if (typeof WebSocket !== 'function') fail('当前 Node 没有全局 WebSocket（需要 Node 22+）。')
  cdpSocket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    cdpSocket.addEventListener('open', resolve, { once: true })
    cdpSocket.addEventListener('error', () => reject(new Error('ws error')), { once: true })
  })
}

function cdpSend(method, params) {
  const id = ++cdpSeq
  cdpSocket.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`CDP ${method} 超时`)), 30000)
    const onMessage = (event) => {
      let msg
      try { msg = JSON.parse(event.data) } catch { return }
      if (msg.id !== id) return
      clearTimeout(timer)
      cdpSocket.removeEventListener('message', onMessage)
      if (msg.error) reject(new Error(msg.error.message ?? JSON.stringify(msg.error)))
      else resolve(msg.result)
    }
    cdpSocket.addEventListener('message', onMessage)
  })
}

async function evalJs(expression) {
  const r = await cdpSend('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}

/** 页面内工具库。每次都重装——否则改了 helper 但页面里还挂着旧版。 */
const PAGE_HELPERS = `
(() => {
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const score = (el) => (el.tagName === 'BUTTON' ? 10000 : 0)
    + (el.getAttribute('role') === 'menuitem' ? 5000 : 0)
    + (el.getAttribute('role') === 'tab' ? 3000 : 0)
    + el.querySelectorAll('*').length;
  const byText = (text, opts = {}) => {
    const target = norm(text);
    const exact = opts.exact !== false;
    const nodes = [...document.querySelectorAll('button, a, [role="menuitem"], [role="tab"], div, span, li')].filter((el) => {
      const t = norm(el.textContent);
      if (!t) return false;
      return exact ? t === target : t.includes(target);
    });
    return nodes.sort((a, b) => score(b) - score(a))[0] || null;
  };
  const clickText = (text, opts = {}) => {
    const el = byText(text, opts);
    if (!el) return { ok: false, reason: 'not found: ' + text };
    el.scrollIntoView({ block: 'center' });
    el.click();
    return { ok: true, tag: el.tagName, cls: String(el.className).slice(0, 40), text: norm(el.textContent).slice(0, 40) };
  };
  const setText = (value) => {
    const el = document.querySelector('textarea') || document.querySelector('[contenteditable="true"]');
    if (!el) return { ok: false, reason: 'no textarea' };
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, value);
    } else {
      el.textContent = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, length: value.length };
  };
  window.__imctl = { byText, clickText, setText, norm };
  return 'ok';
})()`

// ---------------------------------------------------------------- 命令
async function cmdHealth() {
  const base = await detectBase()
  const models = await api(base, '/api/im/models')
  console.log(JSON.stringify({ base, models: models.length, first: models[0] }, null, asJson ? 0 : 2))
}

async function cmdGroups() {
  const base = await detectBase()
  const state = await loadState(base)
  const rows = (state.threads ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    kind: t.kind,
    msgs: (t.messages ?? []).length,
    facts: (t.facts ?? []).length,
    consensus: Boolean(t.consensusState),
    root: t.projectRoot,
  }))
  if (asJson) return console.log(JSON.stringify(rows))
  for (const r of rows) console.log(`${r.title}  [${r.kind}]  msgs=${r.msgs} facts=${r.facts} consensus=${r.consensus}  ${r.id}`)
}

async function cmdMessages() {
  const base = await detectBase()
  const state = await loadState(base)
  const thread = findThread(state, positional.shift() ?? '')
  const limit = Number(positional.shift() ?? 8)
  const rows = (thread.messages ?? []).slice(-limit).map((m) => ({
    seq: m.seq,
    kind: m.kind,
    author: m.authorName,
    evidence: (m.evidenceRefs ?? []).filter(Boolean).length,
    text: (m.text ?? '').replace(/\s+/g, ' ').slice(0, 160),
  }))
  if (asJson) return console.log(JSON.stringify(rows))
  for (const r of rows) console.log(`#${r.seq} [${r.kind}] ${r.author} ev=${r.evidence} :: ${r.text}`)
}

async function cmdMetrics() {
  const base = await detectBase()
  const state = await loadState(base)
  const thread = findThread(state, positional.shift() ?? '')
  const file = join(groupDir(thread), 'metrics.jsonl')
  if (!existsSync(file)) return console.log(`没有指标文件：${file}`)
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const rows = lines.map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const byKind = {}
  for (const r of rows) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1
  const tail = rows.slice(-6).map((r) => ({ kind: r.kind, ok: r.fields?.ok, purpose: r.fields?.purpose, error: r.fields?.error ?? undefined }))
  if (asJson) return console.log(JSON.stringify({ byKind, tail }))
  console.log('按类型：', JSON.stringify(byKind))
  for (const r of tail) console.log(`- ${r.kind} ${r.purpose ?? ''} ok=${r.ok ?? '-'} ${r.error ? String(r.error).slice(0, 80) : ''}`)
}

async function cmdSummary() {
  const base = await detectBase()
  const state = await loadState(base)
  const thread = findThread(state, positional.shift() ?? '')
  const file = summaryPath(thread)
  if (!existsSync(file)) return console.log(`还没有汇总文件：${file}`)
  console.log(readFileSync(file, 'utf8'))
}

async function cmdEval() {
  const expr = positional.join(' ')
  if (!expr) fail('用法：imctl eval "<js 表达式>"')
  await cdpConnect()
  console.log(JSON.stringify(await evalJs(expr)))
}

async function cmdClick() {
  const text = positional.join(' ')
  if (!text) fail('用法：imctl click <按钮文字>')
  await cdpConnect()
  await evalJs(PAGE_HELPERS)
  const r = await evalJs(`JSON.stringify(window.__imctl.clickText(${JSON.stringify(text)}))`)
  console.log(r)
}

async function cmdUi() {
  await cdpConnect()
  const dump = await evalJs(`JSON.stringify({
    title: document.title,
    buttons: [...new Set([...document.querySelectorAll('button')].map(b => (b.textContent||'').trim()).filter(Boolean))].slice(0, 60),
    inputs: [...document.querySelectorAll('textarea, input')].map(i => i.placeholder || i.tagName).slice(0, 20)
  })`)
  console.log(dump)
}

async function cmdSend() {
  const title = positional.shift()
  const text = positional.shift()
  if (!title || !text) fail('用法：imctl send <群名> "<消息>"')
  await cdpConnect()
  await evalJs(PAGE_HELPERS)
  const nav = await evalJs(`JSON.stringify(window.__imctl.clickText('专家团队', { exact: true }))`)
  await new Promise((r) => setTimeout(r, 900))
  const open = await evalJs(`JSON.stringify(window.__imctl.clickText(${JSON.stringify(title)}, { exact: false }))`)
  await new Promise((r) => setTimeout(r, 900))
  const fill = await evalJs(`JSON.stringify(window.__imctl.setText(${JSON.stringify(text)}))`)
  await new Promise((r) => setTimeout(r, 300))
  const send = await evalJs(`JSON.stringify(window.__imctl.clickText('发送', { exact: false }))`)
  console.log(JSON.stringify({ nav: JSON.parse(nav), open: JSON.parse(open), fill: JSON.parse(fill), send: JSON.parse(send) }))
}

async function cmdShot() {
  const out = positional.shift() ?? 'imctl-shot.png'
  const clipSelector = flags.get('clip')
  const scale = Number(flags.get('scale') ?? 1)
  await cdpConnect()
  if (Number.isFinite(scale) && scale > 1) {
    const size = await evalJs('JSON.stringify({ w: window.innerWidth, h: window.innerHeight })')
    const { w, h } = JSON.parse(size)
    await cdpSend('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: scale, mobile: false,
    })
    await new Promise((r) => setTimeout(r, 400))
  }
  let clip
  if (clipSelector) {
    const box = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(String(clipSelector))});
      if (!el) return 'null';
      const r = el.getBoundingClientRect();
      return JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    })()`)
    if (box === 'null') fail(`找不到元素：${clipSelector}`)
    const rect = JSON.parse(box)
    if (rect.width < 10 || rect.height < 10) fail(`元素尺寸过小：${box}`)
    clip = { ...rect, scale: 1 }
  }
  const shot = await cdpSend('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })
  if (Number.isFinite(scale) && scale > 1) await cdpSend('Emulation.clearDeviceMetricsOverride', {})
  const { writeFileSync } = await import('node:fs')
  writeFileSync(out, Buffer.from(shot.data, 'base64'))
  console.log(JSON.stringify({ saved: out, clip: clip ?? 'viewport', scale }))
}

const commands = {
  health: cmdHealth,
  groups: cmdGroups,
  messages: cmdMessages,
  metrics: cmdMetrics,
  summary: cmdSummary,
  send: cmdSend,
  click: cmdClick,
  eval: cmdEval,
  ui: cmdUi,
  shot: cmdShot,
  help: () => {
    console.log(`imctl —— 专家团队控制工具

读（HTTP，随时可用）：
  health / groups / messages <群> [n] / metrics <群> / summary <群>

写（CDP，需 DSH 带 --remote-debugging-port=9222）：
  send <群名> "<消息>"     进群 → 填输入框 → 点发送（走真实界面，流式）
  click <按钮文字>          按文字点按钮
  ui                        打印当前页按钮与输入框
  eval "<js>"               在渲染进程执行表达式
  shot <out.png> [--clip CSS选择器] [--scale 2]  截图（可截元素、可 2 倍图）

通用：--base http://127.0.0.1:<port>  --cdp http://127.0.0.1:9222  --json`)
  },
}

const run = commands[cmd] ?? commands.help
try {
  await run()
} catch (err) {
  fail(err instanceof Error ? err.message : String(err))
} finally {
  try { cdpSocket?.close() } catch { /* ignore */ }
}
