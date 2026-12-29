// Tiny static server + Chrome DevTools driver, so the browser tests need nothing but Node and Chrome.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function serve(root) {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      const body = await readFile(join(root, path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': MIME[extname(path)] || (path === '/' ? MIME['.html'] : 'application/octet-stream') });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

export async function launch() {
  const dir = await mkdtemp(join(tmpdir(), 'nbs-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((ok, fail) => {
    let text = '';
    proc.stderr.on('data', (d) => { text += d; const m = text.match(/ws:\/\/\S+/); if (m) ok(m[0]); });
    proc.on('exit', () => fail(new Error('Chrome did not start: ' + text)));
  });
  const socket = new WebSocket(ws);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  let id = 0;
  const waiting = new Map(), pages = new Map();
  socket.onclose = () => {
    for (const w of waiting.values()) w.fail(new Error(w.method + ': browser disconnected'));
    waiting.clear();
  };
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (!w) return; if (m.error) w.fail(new Error(`${w.method}: ${m.error.message}`)); else w.ok(m.result); } else pages.get(m.sessionId)?.(m.method, m.params);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const n = ++id, timer = setTimeout(() => { waiting.delete(n); fail(new Error(`${method} timed out`)); }, 40000);
    waiting.set(n, { ok: (v) => { clearTimeout(timer); ok(v); }, fail: (e) => { clearTimeout(timer); fail(e); }, method });
    socket.send(JSON.stringify({ id, method, params, sessionId })); });

  async function page({ width = 1280, height = 800, scale = 2, mobile = false, lang = 'zh-CN' } = {}) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const problems = [], external = [], requests = [];
    pages.set(sessionId, (method, p) => {
      if (method === 'Runtime.exceptionThrown') problems.push('exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
      if (method === 'Runtime.consoleAPICalled' && /error|warning|assert/.test(p.type)) problems.push(`console.${p.type}: ` + p.args.map((a) => a.value ?? a.description).join(' '));
      if (method === 'Log.entryAdded' && /error|warning/.test(p.entry.level)) problems.push(`log: ${p.entry.text} ${p.entry.url || ''}`);
      if (method === 'Network.responseReceived') { requests.push(p.response.url); if (p.response.status >= 400) problems.push(`HTTP ${p.response.status} ${p.response.url}`); }
      if (method === 'Network.requestWillBeSent' && !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(p.request.url)) external.push(p.request.url);
      if (method === 'Network.loadingFailed' && !p.canceled) problems.push('load failed: ' + p.errorText);
    });
    await Promise.all([s('Page.enable'), s('Runtime.enable'), s('Log.enable'), s('Network.enable')]);
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
    await s('Emulation.setLocaleOverride', { locale: lang }).catch(() => {});
    await s('Emulation.setUserAgentOverride', { userAgent: 'nbs-e2e Chrome', acceptLanguage: lang });
    await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (mobile) await s('Emulation.setTouchEmulationEnabled', { enabled: true });
    const run = async (fn, ...args) => {
      const expression = typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(args)})`;
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (fn, ...args) => { const end = Date.now() + 32000; for (;;) { const v = await run(fn, ...args); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + fn); await sleep(40); } };
    const mouse = (type, x, y, button = 'none', buttons = 0) => s('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    return {
      problems, external, requests, run, until, send: s,
      goto: async (url) => {
        const { errorText } = await s('Page.navigate', { url });
        if (errorText) throw new Error(errorText);
        await until(() => document.readyState === 'complete' && !!document.querySelector('#board')?.style.width &&
          (!new URL(location.href).searchParams.has('qa') || !!globalThis.__nbs));
      },
      move: (x, y) => mouse('mouseMoved', x, y),
      click: async (x, y, button = 'left') => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, button, { left: 1, right: 2, middle: 4 }[button]); await mouse('mouseReleased', x, y, button); },
      // A quick tap sends its release right behind the press, so a slow reply can never stretch it into a long press.
      tap: async (x, y, hold = 0) => { const down = s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); if (hold) { await down; await sleep(hold); } await Promise.all([down, s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })]); },
      /** A finger that lands, moves through `steps` points and lifts. */
      drag: async (x, y, dx, dy, steps = 8) => {
        await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= steps; i++) { await s('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / steps, y: y + dy * i / steps }] }); await sleep(16); }
        await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      touch: (type, x, y) => s('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }),
      key: async (key, code = key, vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key]) => { await s('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); },
      size: (w, h, sc = scale, m = mobile) => s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: sc, mobile: m }),
      shot: async () => Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
      close: () => send('Target.closeTarget', { targetId }),
    };
  }
  return { page, close: async () => {
    await send('Browser.close').catch(() => {});
    socket.close();
    if (proc.exitCode === null && proc.signalCode === null) await new Promise(ok => proc.once('exit', ok));
    // On macOS a surviving Chrome crash reporter can inherit this pipe. It
    // must not keep a finished screenshot job running after Chrome exits.
    proc.stderr.destroy();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  } };
}

/** Next move for a player who only uses logic: {kind:'sweep'|'lock', i}. */
export const nextMove = () => {
  const { game, deduce } = globalThis.__nbs;
  if (game.state === 'ready') return { kind: 'sweep', i: Math.floor(game.rows / 2) * game.cols + Math.floor(game.cols / 2) };
  if (game.state !== 'playing') return null;
  const d = deduce(game.cols, game.rows, game.track.mines, game.shown());
  const safe = [...d.safe].find((i) => !game.open[i]);
  const mine = [...d.mines].find((i) => !game.flag[i]);
  return mine !== undefined ? { kind: 'lock', i: mine } : safe !== undefined ? { kind: 'sweep', i: safe } : { kind: 'stuck' };
};
