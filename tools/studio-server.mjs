#!/usr/bin/env node
/**
 * studio-server.mjs — run Pietro Studio standalone, no Claude needed. Lives at pietro-dispatch root:
 * the hub (index.html) and schedule (dashboard.html) are the operating layer of dispatch.
 *
 *   node tools/studio-server.mjs [--port 8770] [--no-open]
 *
 * Serves the studio folder over localhost and gives dashboard.html a live backend:
 *   GET  /api/data              assets joined with calendar + saved week plan
 *   POST /api/refresh           re-run scan-assets.mjs, then return fresh data
 *   POST /api/plan              save week placements to db/plan.json (slots computed server-side)
 *   POST /api/schedule          save plan, then spawn publish.mjs apply-plan (LinkedIn Chrome)
 *   POST /api/render            { kind, spec, slug, title, caption }: render a fluxogram or slides into work/, ready for review and `npm run deliver`
 *   POST /api/post              { post_id }: post it right now, same as `npm run dispatch -- <post_id> --override`
 *   GET  /api/run               status + log of the current/last schedule run
 *
 * Placements arrive as { asset_id, local: { y, m, d, h } } in the studio timezone;
 * slot_iso is derived here with the same DST-safe conversion the slot engine uses.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, stat, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { loadSlots, loadCalendar, zonedLocalToUtcIso } from './slot-engine.mjs';
import { buildDashboard } from './dashboard-data.mjs';
import { putFile } from '../pipeline/deliver.mjs';
import { postType } from '../pipeline/post-types.mjs';
import { writeJsonAtomic } from './atomic-json.mjs';
import { findPost } from './post-id.mjs';
import { loadConfig } from '../pipeline/social/config.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOLS_DIR, '..');
const DB_DIR = join(ROOT, 'db');
const PLAN_PATH = join(DB_DIR, 'plan.json');
const LIVE = new Set(['pending', 'scheduled', 'verified']);

function arg(name, fallback) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; }
// 8765 is permanently held by the rclone WebDAV mount for the Drive; Studio defaults to 8770
// and auto-advances if the port is busy, so a double-click never dies on EADDRINUSE.
const PORT = Number(arg('--port', 8770));
const MAX_PORT_TRIES = 20;
const NO_OPEN = process.argv.includes('--no-open');

// sibling mounts: the hub opens generator templates and the fluxogram editor straight
// from Studio, /queue/ serves the media thumbs and /assets/bg-db/ the editor's background library (PACS0011).
const MOUNTS = [
  { prefix: '/renderer/', root: resolve(ROOT, 'renderer') },
  { prefix: '/queue/',    root: resolve(ROOT, '..', '..', 'queue') },
  { prefix: '/assets/bg-db/', root: resolve(ROOT, '..', '..', 'assets', 'bg-db') },
];

// single-file aliases: quote.html fetches quotes.tsv beside itself, and the library lives in the quote repo
const QUOTES_TSV = resolve(ROOT, 'quotes', 'quotes.tsv');
// renderer/pdf-report/style.css imports the brand tokens from the sibling pietro.works repo
const TOKENS_CSS = resolve(ROOT, '..', 'pietro.works', 'design', 'pietro-tokens.css');
const ALIASES = { '/renderer/quotes.tsv': QUOTES_TSV, '/pietro.works/design/pietro-tokens.css': TOKENS_CSS };
// the static root is the repo, so keep source, data and VCS out of reach; Studio pages only need
// db/dashboard.json (static fallback) and db/thumbs/ from db/
const DENY = [/^\/\./, /^\/node_modules\//, /^\/tools\//, /^\/pipeline\//, /^\/work\//, /^\/db\/(?!dashboard\.json$|thumbs\/)/];

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.tsv': 'text/tab-separated-values; charset=utf-8', '.woff2': 'font/woff2' };

const run = { proc: null, log: '', exitCode: null, startedAt: null };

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

function pad2(n) { return String(n).padStart(2, '0'); }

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

async function loadPlan() {
  try { const p = JSON.parse(await readFile(PLAN_PATH, 'utf8')); return Array.isArray(p) ? p : []; }
  catch { return []; }
}

async function apiData() {
  // no card limit: assets sort by date and undated quotes sit last, so any cap hides the whole quote library
  const [dashboard, calendar, plan, slots] = await Promise.all([buildDashboard(Infinity), loadCalendar(), loadPlan(), loadSlots()]);
  return { ...dashboard, calendar, plan, tzNowIso: new Date().toISOString(), timezone: slots.timezone };
}

function spawnNode(args, onLine) {
  return new Promise((resolveP) => {
    const p = spawn(process.execPath, args, { cwd: ROOT });
    const eat = (c) => { for (const l of c.toString().split('\n')) if (l.trim()) onLine(l); };
    p.stdout.on('data', eat); p.stderr.on('data', eat);
    p.on('close', (code) => resolveP(code));
  });
}

/** Turn client placements into validated plan rows with server-computed slots. */
async function buildPlanRows(placements) {
  const slots = await loadSlots();
  const calendar = await loadCalendar();
  const liveSlots = new Set(calendar.filter((b) => LIVE.has(b.status)).map((b) => b.slot_iso));
  const liveAssets = new Set(calendar.filter((b) => LIVE.has(b.status)).map((b) => b.asset_id));
  const seen = new Set();
  const rows = []; const rejected = [];
  for (const p of placements || []) {
    const L = p.local || {};
    if (!p.asset_id || ![L.y, L.m, L.d, L.h].every(Number.isInteger)) { rejected.push({ ...p, reason: 'malformed' }); continue; }
    const slot_iso = zonedLocalToUtcIso({ year: L.y, month: L.m, day: L.d, hour: L.h, minute: 0 }, slots.timezone);
    const slot_local = `${L.y}-${pad2(L.m)}-${pad2(L.d)} ${pad2(L.h)}:00 ${slots.timezone}`;
    if (Date.parse(slot_iso) < Date.now() + 30 * 60e3) { rejected.push({ asset_id: p.asset_id, slot_local, reason: 'past or < 30 min away' }); continue; }
    if (liveSlots.has(slot_iso)) { rejected.push({ asset_id: p.asset_id, slot_local, reason: 'slot already booked' }); continue; }
    if (liveAssets.has(p.asset_id)) { rejected.push({ asset_id: p.asset_id, slot_local, reason: 'asset already scheduled' }); continue; }
    if (seen.has(slot_iso)) { rejected.push({ asset_id: p.asset_id, slot_local, reason: 'duplicate slot in plan' }); continue; }
    seen.add(slot_iso);
    rows.push({ asset_id: p.asset_id, slot_iso, slot_local });
  }
  return { rows, rejected };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const path = url.pathname;

    // POSTs start renders and LinkedIn runs: accept only JSON from Studio's own origin, so a
    // web page in another tab cannot fire a no-cors text/plain POST at /api/schedule
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      const host = req.headers.host || '';
      const sameOrigin = !origin || origin === `http://${host}`;
      if (!sameOrigin || !(req.headers['content-type'] || '').startsWith('application/json')) {
        return send(res, 403, { error: 'POST must be application/json from the Studio origin' });
      }
    }

    if (path === '/api/data' && req.method === 'GET') return send(res, 200, await apiData());

    if (path === '/api/refresh' && req.method === 'POST') {
      let log = '';
      const code = await spawnNode([join(TOOLS_DIR, 'scan-assets.mjs')], (l) => { log += `${l}\n`; });
      if (code !== 0) return send(res, 500, { error: 'scan-assets failed', log });
      return send(res, 200, { ok: true, log, data: await apiData() });
    }

    if (path === '/api/plan' && req.method === 'POST') {
      const body = await readBody(req);
      const { rows, rejected } = await buildPlanRows(body.placements);
      await writeJsonAtomic(PLAN_PATH, rows);
      return send(res, 200, { ok: true, saved: rows.length, rejected });
    }

    if (path === '/api/schedule' && req.method === 'POST') {
      if (run.proc) return send(res, 409, { error: 'a schedule run is already in progress' });
      const body = await readBody(req);
      const { rows, rejected } = await buildPlanRows(body.placements);
      if (!rows.length) return send(res, 400, { error: 'nothing schedulable in the plan', rejected });
      await writeJsonAtomic(PLAN_PATH, rows);
      run.log = ''; run.exitCode = null; run.startedAt = new Date().toISOString();
      run.proc = spawn(process.execPath, [join(TOOLS_DIR, 'publish.mjs'), 'apply-plan', '--plan', PLAN_PATH], { cwd: ROOT });
      const eat = (c) => { run.log += c.toString(); if (run.log.length > 200000) run.log = run.log.slice(-100000); };
      run.proc.stdout.on('data', eat); run.proc.stderr.on('data', eat);
      run.proc.on('close', (code) => { run.exitCode = code; run.proc = null; });
      return send(res, 200, { ok: true, planned: rows.length, rejected });
    }

    // POST BUTTON (server): the hover button on dashboard.html calls this with the post's own ID
    if (path === '/api/post' && req.method === 'POST') {
      const { post_id } = await readBody(req);
      const post = await findPost(post_id);
      if (!(await loadConfig()).safety.allowLive) return send(res, 409, { error: 'safety.allowLive is false in pipeline/social/config.json' });
      if (run.proc) return send(res, 409, { error: 'another LinkedIn run is in progress' });
      run.log = ''; run.exitCode = null; run.startedAt = new Date().toISOString();
      run.proc = spawn(process.execPath, [join(TOOLS_DIR, 'publish.mjs'), 'apply', '--ids', post.asset_id, '--override'], { cwd: ROOT });
      const eat = (c) => { run.log += c.toString(); };
      run.proc.stdout.on('data', eat); run.proc.stderr.on('data', eat);
      run.proc.on('close', (code) => { run.exitCode = code; run.proc = null; });
      return send(res, 200, { ok: true });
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

    if (path === '/api/run' && req.method === 'GET') {
      return send(res, 200, { running: Boolean(run.proc), exitCode: run.exitCode, startedAt: run.startedAt, log: run.log.slice(-8000) });
    }

    // static files, path-confined to the studio folder or an allowed sibling mount
    const rel = decodeURIComponent(path) === '/' ? '/index.html' : decodeURIComponent(path);
    if (ALIASES[rel]) {
      const info = await stat(ALIASES[rel]).catch(() => null);
      if (!info) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[extname(rel)] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-store' });
      return createReadStream(ALIASES[rel]).pipe(res);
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
    if (ext === '.html' || ext === '.json') head['Cache-Control'] = 'no-store';   // edits reach the browser without a hard refresh
    res.writeHead(200, head);
    createReadStream(file).pipe(res);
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
