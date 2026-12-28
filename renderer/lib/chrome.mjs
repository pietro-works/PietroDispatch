/**
 * chrome.mjs — the headless Chrome the renderers share: a local server for the template and its
 * assets, a throwaway Chrome driven over CDP, and a page opened at a fixed size. Each renderer keeps
 * its own spec, its own waits and its own way of taking the picture.
 *
 * Posting does not use this: posts go through Buffer (tools/buffer.mjs).
 */
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createReadStream, constants as FS } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOAD_TIMEOUT = 120000;   // the templates sit in a synced folder, so a cold read can be slow

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

/** Serve a folder on a free local port. `files` maps a URL path to a file outside it. */
export async function startStaticServer(dir, files = {}) {
  const root = resolve(dir);
  const server = createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      const mapped = Object.hasOwn(files, rel);
      const path = mapped ? files[rel] : resolve(root, `.${rel}`);
      if (!mapped && !path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
      const info = await stat(path);
      if (!info.isFile()) throw new Error('not a file');
      res.writeHead(200, { 'Content-Type': MIME[extname(path).toLowerCase()] || 'application/octet-stream', 'Content-Length': info.size });
      createReadStream(path).pipe(res);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

// --chrome, then CHROME_BIN, then the usual places, then whatever is on PATH.
async function resolveChrome(explicit) {
  if (explicit) return explicit;
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const usual = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  ];
  for (const c of usual) { try { await access(c, FS.X_OK); return c; } catch {} }
  return 'google-chrome';
}

class Cdp {
  constructor(wsUrl, timeout) {
    this.ws = new WebSocket(wsUrl); this.timeout = timeout; this.id = 1; this.pending = new Map(); this.listeners = new Map();
    this.ready = new Promise((res, rej) => { this.ws.addEventListener('open', res, { once: true }); this.ws.addEventListener('error', rej, { once: true }); });
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej, timer } = this.pending.get(m.id); clearTimeout(timer); this.pending.delete(m.id);
        m.error ? rej(new Error(m.error.data ? `${m.error.message}: ${JSON.stringify(m.error.data)}` : m.error.message)) : res(m.result || {});
      } else if (m.method) for (const l of this.listeners.get(m.method) || []) l(m);
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const { rej, timer } of this.pending.values()) { clearTimeout(timer); rej(new Error('Chrome closed the connection')); }
      this.pending.clear();
    });
  }
  async call(method, params = {}, sessionId) {
    await this.ready; if (this.closed) throw new Error('Chrome closed the connection'); const id = this.id++; const payload = { id, method, params }; if (sessionId) payload.sessionId = sessionId;
    const p = new Promise((res, rej) => { const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP timeout: ${method}`)); }, this.timeout); this.pending.set(id, { res, rej, timer }); });
    this.ws.send(JSON.stringify(payload)); return p;
  }
  /** Resolves true on the event, false if `ms` pass or Chrome goes away first. */
  once(method, sessionId, ms) {
    return new Promise((res) => {
      const done = (ok) => { clearTimeout(timer); this.ws.removeEventListener('close', gone); this.listeners.set(method, this.listeners.get(method).filter((x) => x !== l)); res(ok); };
      const l = (m) => { if (m.sessionId === sessionId) done(true); };
      const gone = () => done(false);
      const timer = setTimeout(gone, ms);
      this.ws.addEventListener('close', gone);
      this.listeners.set(method, [...(this.listeners.get(method) || []), l]);
    });
  }
}

/**
 * Start a throwaway headless Chrome. `args` adds flags, `timeout` is the limit for one CDP call.
 * Returns openPage(url, metrics) and close(); always close() in a finally block.
 */
export async function launchChrome({ chrome, args = [], timeout = 60000 } = {}) {
  const bin = await resolveChrome(chrome);
  const userDataDir = await mkdtemp(join(tmpdir(), 'pietro-render-chrome-'));
  const proc = spawn(bin, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-dev-shm-usage', ...args,
    '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = ''; let failed = null;
  proc.stderr.on('data', (c) => { stderr += c.toString(); });
  proc.once('error', (e) => { failed = e; });
  const exited = new Promise((r) => { proc.once('exit', r); proc.once('error', r); });
  // Chrome's children can still be writing here, so retry, and never let the cleanup hide the real error.
  const removeProfile = () => rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  const abort = async (message) => { proc.kill('SIGKILL'); await exited; await removeProfile(); throw new Error(message); };
  let port = null;
  for (let i = 0; i < 100 && !port && !failed; i += 1) {
    try { port = Number((await readFile(join(userDataDir, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch {}
    if (!port) await sleep(100);
  }
  if (!port) await abort(`Chrome gave no DevTools port. Is "${bin}" a Chrome binary?\n${failed ? failed.message : stderr.slice(0, 500)}`);
  let cdp;
  try {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    cdp = new Cdp(version.webSocketDebuggerUrl, timeout);
    await cdp.ready;
  } catch (e) { await abort(`Chrome started but did not answer: ${e.message || 'connection refused'}`); }

  /** Open a URL and wait for its load event. Returns page(method, params), one CDP call on that page. It throws when a script fails in there, because the picture would be the wrong one. */
  async function openPage(url, metrics) {
    const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
    const page = async (method, params = {}) => {
      const r = await cdp.call(method, params, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r;
    };
    await page('Page.enable'); await page('Runtime.enable');
    if (metrics) await page('Emulation.setDeviceMetricsOverride', { mobile: false, ...metrics });
    const load = cdp.once('Page.loadEventFired', sessionId, LOAD_TIMEOUT);
    await page('Page.navigate', { url });
    if (!await load) throw new Error(`the page did not finish loading: ${url}`);
    return page;
  }

  async function close() {
    try { await cdp.call('Browser.close'); } catch {}
    const killer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
    await exited; clearTimeout(killer);
    await removeProfile();
  }

  return { openPage, close };
}
