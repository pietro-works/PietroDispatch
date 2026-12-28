#!/usr/bin/env node
/**
 * studio-server.mjs — run Pietro Studio on this Mac, no Claude needed. It serves the pages at the repo root
 * and gives them a backend:
 *
 *   node tools/studio-server.mjs [--port 8770] [--no-open]
 *
 *   GET  /api/data                                         every story with its versions, status and media
 *   POST /api/book    { post_id, local, caption }          give a post a time ("2027-01-31T09:00", studio zone)
 *   POST /api/edit    { post_id, slot_iso, local, caption }  change a booking
 *   POST /api/cancel  { post_id, slot_iso }                take a booking off the schedule
 *   POST /api/now     { post_id, caption }                 post it right now, once
 *   POST /api/send    {}                                   send waiting posts into Buffer's free places
 *   POST /api/sync    {}                                   read back from Buffer, then rescan the queue
 *   POST /api/render  { kind, spec, slug, title, caption } render a fluxogram or slides into work/, ready for review and `npm run deliver`
 *
 * Every booking route runs publish.mjs, which owns the calendar, waits for it, and answers { ok, message, data } or { error, data }.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, stat, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { loadSlots, loadCalendar, isNative, slotFromLocal } from './slot-engine.mjs';
import { buildStories } from './dashboard-data.mjs';
import { putFile } from '../pipeline/deliver.mjs';
import { postType } from '../pipeline/post-types.mjs';
import { writeJsonAtomic } from './atomic-json.mjs';
import { findPost } from './post-id.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOLS_DIR, '..');

function arg(name, fallback) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; }
// 8765 is permanently held by the rclone WebDAV mount for the Drive; Studio defaults to 8770
// and auto-advances if the port is busy, so a double-click never dies on EADDRINUSE.
const PORT = Number(arg('--port', 8770));
const MAX_PORT_TRIES = 20;
const NO_OPEN = process.argv.includes('--no-open');
const SCAN_LIMIT = process.env.BUFFER_TEST_URL ? 1500 : 10 * 60e3;   // a full scan of the Drive takes one to two minutes

// sibling mounts: the hub opens generator templates and the fluxogram editor straight
// from Studio, /queue/ and /assets/linkedin-images-2160/ serve the full-size pictures (dashboard-data.mjs) and /assets/bg-db/ the editor's background library (PACS0011).
const MOUNTS = [
  { prefix: '/renderer/', root: resolve(ROOT, 'renderer') },
  { prefix: '/queue/',    root: resolve(ROOT, '..', '..', 'queue') },
  { prefix: '/assets/linkedin-images-2160/', root: resolve(ROOT, '..', '..', 'assets', 'linkedin-images-2160') },
  { prefix: '/assets/bg-db/', root: resolve(ROOT, '..', '..', 'assets', 'bg-db') },
];

// single-file aliases: quote.html fetches quotes.tsv beside itself, and the library lives in the quote repo
const QUOTES_TSV = resolve(ROOT, 'quotes', 'quotes.tsv');
// renderer/pdf-report/style.css imports the brand tokens from the sibling pietro.works repo
const TOKENS_CSS = resolve(ROOT, '..', 'pietro.works', 'design', 'pietro-tokens.css');
const ALIASES = { '/renderer/quotes.tsv': QUOTES_TSV, '/pietro.works/design/pietro-tokens.css': TOKENS_CSS };
// the static root is the repo, so keep source, data and VCS out of reach; Studio pages only need db/thumbs/ from db/
const DENY = [/^\/\./, /^\/node_modules\//, /^\/tools\//, /^\/pipeline\//, /^\/work\//, /^\/quotes\//, /^\/db\/(?!thumbs\/)/];

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.tsv': 'text/tab-separated-values; charset=utf-8', '.woff2': 'font/woff2' };

// ---- render from the editors ----
// A render is staged, never delivered: work/<kind>-<DATE>-<slug>/ is what a skill run leaves behind, so it
// goes through the same review gates and the same `npm run deliver`. A slug that is already staged is
// updated in its own folder, which is how a delivered post gets fixed in place.
const ENV_DIR = resolve(ROOT, '..', '..');
const WORK_DIR = join(ROOT, 'work');
const RENDER_KINDS = {
  fluxogram: { spec: 'spec.json', args: (dir) => [join(ROOT, 'renderer', 'fluxogram.mjs'), '--data', join(dir, 'spec.json'), '--out', join(dir, 'fluxogram.png'), '--format', 'png', '--width', '2400'] },
  slides: { spec: 'slides.json', args: (dir) => [join(ROOT, 'renderer', 'slides.mjs'), '--deck', join(dir, 'slides.json'), '--root', dir, '--out', join(dir, 'slides'), '--pdf', join(dir, 'slides.pdf'), '--check-fit'] },
};
let renderBusy = false;

/** One background as { rel, buf }, read and checked but not written yet. */
async function loadBackground(value, dir, name, label, pngOnly) {
  if (typeof value !== 'string' || !value) throw new Error(`${label} has a placeholder background; load a deck with real ones`);
  const data = /^data:image\/(png|jpe?g);base64,(.+)$/s.exec(value);
  let buf; let ext;
  if (data) { ext = data[1] === 'png' ? 'png' : 'jpg'; buf = Buffer.from(data[2], 'base64'); }
  else {
    const path = value.startsWith('/queue/') ? join(ENV_DIR, decodeURIComponent(value)) : resolve(dir, value);
    const real = await realpath(path).catch(() => { throw new Error(`${label}: background not found: ${value}`); });
    ext = extname(real).slice(1).toLowerCase().replace('jpeg', 'jpg');
    if (!real.startsWith(`${await realpath(ENV_DIR)}/`) || !['png', 'jpg'].includes(ext)) throw new Error(`${label}: background must be a PNG or JPG inside pietro-works-env`);
    buf = await readFile(real);
  }
  if (pngOnly && ext === 'jpg') { buf = await (await import('sharp')).default(buf).png().toBuffer(); ext = 'png'; }   // a deck's backgrounds are delivered as PNG only
  return { rel: `${name}.${ext}`, buf };
}

async function renderKind({ kind, spec, slug, title, caption }) {
  const k = Object.hasOwn(RENDER_KINDS, kind) && RENDER_KINDS[kind];
  if (!k) throw new Error('only fluxogram and slides render from Studio; the other types use their own drivers');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug || '')) throw new Error('the slug needs lowercase words joined by dashes, like pick-the-loop');
  if (!String(title || '').trim()) throw new Error('the post needs a title');
  if (!String(caption || '').trim()) throw new Error('the post needs a caption');
  // The slug is the post: staged or delivered before, it keeps its dated folder, so a fix never becomes a second post.
  const type = postType(kind);
  const mine = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})-${slug}$`);
  const names = async (dir) => (await readdir(dir).catch((e) => { if (e.code === 'ENOENT') return []; throw e; }));
  const dates = [...(await names(WORK_DIR)).filter((n) => n.startsWith(`${kind}-`)).map((n) => n.slice(kind.length + 1)), ...await names(join(ENV_DIR, 'queue', type.queueDir))].map((n) => mine.exec(n)?.[1]).filter(Boolean).sort();
  const name = `${kind}-${dates.pop() || new Date().toLocaleDateString('sv-SE', { timeZone: (await loadSlots()).timezone })}-${slug}`;
  const dir = join(WORK_DIR, name);
  // Read and check every background before the first write: a refused render must leave the staged post as it was.
  const bgs = [];
  if (kind === 'fluxogram') {
    if (spec.bgUrl || spec.bg) { const b = await loadBackground(spec.bgUrl || spec.bg, dir, 'bg', 'the fluxogram'); bgs.push(b); spec.bg = b.rel; delete spec.bgUrl; }
  } else {
    if (!spec.slides?.length) throw new Error('the deck has no slides');
    for (const s of spec.slides) {
      if (!/^[\w-]+$/.test(s.id || '')) throw new Error('every slide needs a plain id, like 01');
      const parts = s.type === 'C' ? [['bgTop', 'a'], ['bgBot', 'b']] : [['bg', '']];
      for (const [key, suffix] of parts) { const b = await loadBackground(s[key], dir, `backgrounds/bg-${s.id}${suffix}`, `slide ${s.id}`, true); bgs.push(b); s[key] = b.rel; }
    }
  }
  await mkdir(dir, { recursive: true });
  // No finished image until this render succeeds, so a failed one cannot be delivered with the old picture.
  const finished = join(dir, type.primary);
  await rm(finished, { force: true });
  for (const { rel, buf } of bgs) {
    const tmp = join(dir, `.bg-${process.pid}`);
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(tmp, buf);
    try { await putFile(tmp, join(dir, rel)); } finally { await rm(tmp, { force: true }); }
  }
  const metaPath = join(dir, 'meta.json');
  const meta = JSON.parse(await readFile(metaPath, 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{"sources":[]}'; throw e; }));
  await writeJsonAtomic(join(dir, k.spec), spec);
  await writeJsonAtomic(metaPath, { ...meta, slug, title: title.trim() });
  await writeFile(join(dir, 'caption.txt'), `${caption.trim()}\n`);
  let log = '';
  const code = await spawnNode(k.args(dir), (l) => { log += `${l}\n`; });
  if (code !== 0) await rm(finished, { force: true });
  return { ok: code === 0, staged: `work/${name}`, next: `npm run deliver -- work/${name}`, log: log.slice(-4000) };
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/** Answers with the exit code, or null once `ms` have passed. */
function spawnNode(args, onLine, input = '', ms = 0) {
  return new Promise((resolveP, rejectP) => {
    const p = spawn(process.execPath, args, { cwd: ROOT });
    let rest = '';   // a line can arrive in two pieces
    const eat = (c) => { const lines = (rest + c).split('\n'); rest = lines.pop(); for (const l of lines) if (l.trim()) onLine(l); };
    for (const out of [p.stdout, p.stderr]) out.setEncoding('utf8').on('data', eat);
    p.on('error', rejectP);
    const limit = ms && setTimeout(() => { p.kill('SIGKILL'); resolveP(null); }, ms);   // it may not die inside a Drive read, so do not wait for 'close'
    p.on('close', (code) => { clearTimeout(limit); if (rest.trim()) onLine(rest); resolveP(code); });
    p.stdin.on('error', () => {}).end(input);
  });
}

const fail = (code, message) => Object.assign(new Error(message), { code });

// ---- booking ----
// One publisher at a time, claimed before anything is awaited: the second half of a double click is refused, not
// queued, so it can never post again. A sync sends nothing, so it waits its turn and the others wait for it.
let running = null;
async function publish(name, args, plan) {
  while (running && (running.name === 'sync') !== (name === 'sync')) await running.done;
  if (running) throw fail(409, running.name === 'sync' ? 'A sync is already running.' : 'Another post is still being sent. Try again in a moment.');
  let release; running = { name, done: new Promise((r) => { release = r; }) };
  try {
    let result = null; let last = '';
    await spawnNode([join(TOOLS_DIR, 'publish.mjs'), ...args], (l) => {
      if (l.startsWith('RESULT ')) result = JSON.parse(l.slice(7)); else { last = l; console.log(l); }
    }, plan ? JSON.stringify(plan) : '');
    if (!result) throw fail(500, `The run stopped early. Sync before trying again. (${last.slice(0, 120)})`);
    if (!result.ok) throw fail(422, result.error);
    return result.message;
  } finally { running = null; release(); }
}

const theTime = async (local) => slotFromLocal(local, (await loadSlots()).timezone);
/** LinkedIn's own bookings are out of Buffer's reach, and a click here must not open a Chrome window. */
async function booking(asset_id, slot_iso) {
  const row = (await loadCalendar()).find((b) => b.asset_id === asset_id && b.status !== 'failed' && Date.parse(b.slot_iso) === Date.parse(slot_iso));
  if (!row) throw fail(409, 'That booking is no longer there. Sync to see what changed.');
  if (isNative(row)) throw fail(409, 'LinkedIn holds this one, so change it there.');
}

const ACTIONS = {
  async book({ post_id, local, caption }) { const { asset_id } = await findPost(post_id); return publish('book', ['apply-plan', '--plan', '-'], [{ asset_id, ...await theTime(local), caption_override: text(caption) }]); },
  async edit({ post_id, slot_iso, local, caption }) {
    const { asset_id } = await findPost(post_id); await booking(asset_id, slot_iso); const to = await theTime(local);
    return publish('edit', ['edit', '--plan', '-'], [{ asset_id, slot_iso, new_slot_iso: to.slot_iso, new_slot_local: to.slot_local, caption: text(caption) }]);
  },
  async cancel({ post_id, slot_iso }) { const { asset_id } = await findPost(post_id); await booking(asset_id, slot_iso); return publish('cancel', ['unschedule', '--ids', asset_id, '--slot', slot_iso]); },
  async now({ post_id, caption }) { const { asset_id } = await findPost(post_id); return publish('now', ['apply-plan', '--plan', '-'], [{ asset_id, now: true, caption_override: text(caption) }]); },
  async send() { return publish('send', ['send']); },
  async sync() {
    const said = []; let log = '';
    const answer = await publish('sync', ['sync']).catch((e) => { said.push(`Buffer could not be checked: ${e.message}`); });   // first, so it never waits for Google Drive
    const scanned = await spawnNode([join(TOOLS_DIR, 'scan-assets.mjs')], (l) => { log += `${l}\n`; }, '', SCAN_LIMIT);   // booking may go on meanwhile
    if (scanned !== 0) { console.error(log); said.push('New posts could not be read from the queue.'); }
    if (said.length === 2) throw fail(502, said.join(' '));
    return [answer, ...said].filter(Boolean).join(' ');
  },
};
/** An emptied caption is a mistake to report, not a reason to fall back to the old text. */
function text(caption) {
  if (typeof caption !== 'string' || !caption.trim()) throw fail(400, 'The caption is empty.');
  return caption.trim();
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const path = url.pathname;

    // POSTs start renders and send posts: accept only JSON from Studio's own origin, so a
    // web page in another tab cannot fire a no-cors text/plain POST at /api/now
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      const host = req.headers.host || '';
      const sameOrigin = !origin || origin === `http://${host}`;
      if (!sameOrigin || !(req.headers['content-type'] || '').startsWith('application/json')) {
        return send(res, 403, { error: 'POST must be application/json from the Studio origin' });
      }
    }

    if (path === '/api/data' && req.method === 'GET') return send(res, 200, await buildStories());

    const action = req.method === 'POST' && path.startsWith('/api/') && path.slice(5);
    if (action && Object.hasOwn(ACTIONS, action)) {
      try {
        const message = await ACTIONS[action](await readBody(req));
        return send(res, 200, { ok: true, message, data: await buildStories() });
      } catch (e) {
        if (!Number.isInteger(e.code)) console.error(e);
        return send(res, Number.isInteger(e.code) ? e.code : 400, { error: e.message, data: await buildStories().catch(() => undefined) });
      }
    }

    if (path === '/api/render' && req.method === 'POST') {
      if (renderBusy) return send(res, 409, { error: 'a render is already in progress' });
      renderBusy = true;
      try {
        const body = await readBody(req);
        const out = await renderKind(body);
        return send(res, out.ok ? 200 : 500, out);
      } catch (e) {
        return send(res, 400, { error: String(e.message || e) });
      } finally { renderBusy = false; }
    }

    // static files, path-confined to the studio folder or an allowed sibling mount
    const rel = decodeURIComponent(path) === '/' ? '/index.html' : decodeURIComponent(path);
    if (ALIASES[rel]) {
      const info = await stat(ALIASES[rel]).catch(() => null);
      if (!info) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[extname(rel)] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-store' });
      return pipeline(createReadStream(ALIASES[rel]), res, () => {});
    }
    let base = ROOT, sub = rel;
    for (const m of MOUNTS) if (rel.startsWith(m.prefix)) { base = m.root; sub = `/${rel.slice(m.prefix.length)}`; break; }
    const file = resolve(base, `.${sub}`);
    // Judge the file the URL really reaches, not its spelling: /x%2f..%2fdb/, //db/ and /DB/ all open db/ on this disk.
    if (!file.startsWith(`${base}/`) || (base === ROOT && DENY.some((re) => re.test(file.slice(ROOT.length).toLowerCase())))) { res.writeHead(403); return res.end(); }
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) { res.writeHead(404); return res.end(); }
    const ext = extname(file).toLowerCase();
    const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': info.size };
    if (['.html', '.json', '.css', '.js', '.mjs'].includes(ext)) head['Cache-Control'] = 'no-store';   // edits reach the browser without a hard refresh
    res.writeHead(200, head);
    pipeline(createReadStream(file), res, () => {});   // pipe() would let one unreadable picture stop the server
  } catch (e) {
    send(res, 500, { error: String(e.message || e) });
  }
});

let bindPort = PORT;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && bindPort < PORT + MAX_PORT_TRIES) {
    console.log(`port ${bindPort} in use, trying ${bindPort + 1}…`);
    bindPort += 1;
    setTimeout(() => server.listen(bindPort, '127.0.0.1'), 100);
    return;
  }
  console.error(`Studio failed to start: ${e.message}`);
  process.exit(1);
});

server.listen(bindPort, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(`Pietro Studio on ${url}`);
  if (!NO_OPEN && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' });
});
