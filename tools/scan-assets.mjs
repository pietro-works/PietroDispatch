#!/usr/bin/env node
/**
 * scan-assets.mjs — index every postable asset on Drive into db/assets.json, with 400px-tall thumbnails in
 * db/thumbs/. It only reads the queue. Post types and their folders come from pipeline/post-types.mjs;
 * the toAssets functions below say what each type becomes. Quotes are a flat library, not a delivery.
 *
 * A thumbnail is rebuilt only when it is missing, older than its source, or --force is passed.
 * A folder or file that cannot be read never costs the rest of the scan: its previous entries are kept
 * and reported. Only something that is really gone leaves the index.
 *
 * Usage: node scan-assets.mjs [--drive <My Drive path>] [--force]
 */
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { writeJsonAtomic } from './atomic-json.mjs';
import { mediaProblem } from './media-check.mjs';
import { POST_TYPES, postType } from '../pipeline/post-types.mjs';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const DB_DIR = resolve(TOOLS_DIR, '..', 'db');
const THUMBS_DIR = join(DB_DIR, 'thumbs');
const ASSETS_PATH = join(DB_DIR, 'assets.json');
const DEFAULT_DRIVE = '/Users/pietro/Library/CloudStorage/GoogleDrive-pietro@unidadezero.com/My Drive';
const THUMB_PX = 400;   // height: every type is square or wide, and a wide card is cropped to its height in the queue
const THUMB_Q = 80;
const PARALLEL = 4;

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
function safeId(id) { return id.replace(/[^a-zA-Z0-9._-]/g, '_'); }
// Only ENOENT means "not there". Any other error is Drive failing to answer, and must not look like a deleted file.
const absent = (value) => (e) => { if (e.code === 'ENOENT') return value; throw e; };
const mtime = (p) => stat(p).then((s) => s.mtimeMs, absent(null));
const exists = async (p) => (await mtime(p)) !== null;
async function readText(p) { return (await readFile(p, 'utf8')).trim(); }
const readTextIf = (p) => readText(p).catch(absent(''));
const readMeta = async (dir) => JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8').catch(absent('{}')));

function titleFromSlug(slug) {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Runs fn over items, PARALLEL at a time, keeping order. */
async function pool(items, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (next < items.length) { const i = next; next += 1; out[i] = await fn(items[i]); } }));
  return out;
}

/** Fills a.thumb_rel. Returns 'built', 'fresh', 'none' (no cover) or 'failed' (the old thumbnail stays). */
async function thumb(a, force) {
  if (!a.cover_path) return 'none';
  const rel = `thumbs/${safeId(a.asset_id)}.jpg`;
  const out = join(DB_DIR, rel);
  const tmp = join(THUMBS_DIR, `.tmp-${process.pid}-${safeId(a.asset_id)}.jpg`);
  let have = null;
  try {
    have = await mtime(out);
    if (have !== null && !force && await mtime(a.cover_path) <= have) { a.thumb_rel = rel; return 'fresh'; }
    const bad = await mediaProblem(a.cover_path);   // sips turns a cut-off PNG into a normal-looking thumbnail
    if (bad) throw new Error(bad);
    await run('sips', ['--resampleHeight', String(THUMB_PX), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(THUMB_Q), a.cover_path, '--out', tmp], { timeout: 120000 });
    if (!(await stat(tmp)).size) throw new Error('sips wrote an empty file');
    await rename(tmp, out);
    a.thumb_rel = rel; return 'built';
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    if (have !== null) a.thumb_rel = rel;
    console.error(`thumb failed ${a.asset_id}: ${e.message}`);
    return 'failed';
  }
}

// ---- what each delivered folder becomes in the index. Key order is part of assets.json: keep it. ----
const dated = (dir) => ({ date: basename(dir).slice(0, 10), slug: basename(dir).slice(11) });

async function singleImage(type, dir) {
  const { date, slug } = dated(dir);
  const img = join(dir, type.primary);
  if (!await exists(img)) return [];
  const meta = await readMeta(dir);
  return [{
    asset_id: `${type.id}:${basename(dir)}`, type: type.id, kind: 'image', date, slug,
    title: meta.title || titleFromSlug(slug),
    caption: await readTextIf(join(dir, 'caption.txt')), media_path: img, cover_path: img, thumb_rel: '',
  }];
}

const TO_ASSETS = {
  async news(type, dir) {
    const cand = basename(dir); const date = basename(dirname(dir)); const slug = cand.replace(/^candidate-\d+-/, '');
    const meta = await readMeta(dir);
    const out = [];
    for (const v of [1, 2]) {
      const img = join(dir, `post-${v}.png`);
      const cap = join(dir, `caption-${v}.txt`);
      if (!await exists(img) || !await exists(cap)) continue;
      out.push({
        asset_id: `news:${date}:${cand}:v${v}`, type: 'news', kind: 'image', date, slug, variation: v,
        title: meta.headline || meta.title || titleFromSlug(slug),
        caption: await readText(cap), media_path: img, cover_path: img, thumb_rel: '',
      });
    }
    return out;
  },
  async slides(type, dir) {
    const { date, slug } = dated(dir);
    const pdf = join(dir, 'slides.pdf'); const cover = join(dir, 'post-01.png'); const cap = join(dir, 'caption.txt');
    if (!await exists(pdf) || !await exists(cap)) return [];
    // PACS0006 — meta.number is the deck's dispatch-posts number, stamped by the archiver; it becomes the
    // LinkedIn document title "Pietro.works IN_THE_LOOP.MD #NNN" — AGENTS.md (known sites, not exhaustive)
    const meta = await readMeta(dir);
    const num = meta.number != null ? String(meta.number).padStart(3, '0') : '';
    return [{
      asset_id: `slides:${basename(dir)}`, type: 'slides', kind: 'document', date, slug, variation: 1, number: num,
      // meta.doc_title overrides for decks outside the IN_THE_LOOP series (meta.title is the deck's content title, not this)
      title: meta.doc_title || (num ? `Pietro.works IN_THE_LOOP.MD #${num}` : titleFromSlug(slug)),
      caption: await readText(cap), media_path: pdf, cover_path: await exists(cover) ? cover : '', thumb_rel: '',
    }];
  },
  async article(type, dir) {
    const { date, slug } = dated(dir);
    const meta = await readMeta(dir); const caption = await readTextIf(join(dir, 'caption.txt'));
    const out = [];
    for (const v of [1, 2]) {
      const img = join(dir, `banner-${v}.png`);
      if (!await exists(img)) continue;
      out.push({
        asset_id: `article:${basename(dir)}:v${v}`, type: 'article', kind: 'image', date, slug, variation: v,
        title: meta.title || meta.variations?.[v - 1]?.headline || titleFromSlug(slug),
        caption, media_path: img, cover_path: img, thumb_rel: '',
        manual_only: true, // an article cover is uploaded by hand at publish time; never schedule it
      });
    }
    return out;
  },
  fluxogram: singleImage,
  tutorial: singleImage,
};

async function folders(type, queue, guard) {
  const root = join(queue, type.queueDir);
  const list = async (dir, re) => (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && re.test(d.name)).map((d) => join(dir, d.name)).sort();
  if (!await exists(root)) return [];
  if (type.depth === 1) return list(root, type.folder);
  return (await Promise.all((await list(root, /^\d{4}-\d{2}-\d{2}$/)).map((d) => guard(d, () => list(d, type.folder))))).flat();
}

/**
 * Quotes: not a delivery folder. A flat library of square quote images, one per quotes.tsv row,
 * each with a `## Post NNN` caption in linkedin-posts.md. Every quotes.tsv row is a candidate.
 * Quote data lives in this repo's quotes/ folder (moved from pietro.works/gen/quote on 2026-12-21).
 * The retired legacy scheduler's queue.tsv (quotes/legacy-queue.tsv) is kept FROZEN as the record of quotes it already
 * posted (status scheduled|skipped); those never re-enter. Everything booked since then lives in
 * db/calendar.json, which the dashboard and publish.mjs read as the live guard.
 */
async function scanQuotes(drive) {
  const assets = [];
  const env = join(drive, 'pietro-works-env');
  const qDir = resolve(TOOLS_DIR, '..', 'quotes');
  const imgDir = join(env, 'assets/linkedin-images-2160');
  const queuePath = join(qDir, 'legacy-queue.tsv');
  const postsPath = join(qDir, 'linkedin-posts.md');
  const tsvPath = join(qDir, 'quotes.tsv');
  // PACS0009 — the frozen legacy queue.tsv is the only record of quotes posted before Studio; a
  // scheduled|skipped row there must never come back — AGENTS.md (known sites, not exhaustive)
  const legacyPosted = new Set();
  for (const r of (await readText(queuePath)).split('\n').slice(1).map((l) => l.split('\t'))) {   // unreadable or missing: throws, and the previous quotes stay
    if (r[0] && (r[5] === 'scheduled' || r[5] === 'skipped')) legacyPosted.add(r[0]);
  }
  const captions = new Map();
  for (const m of (await readText(postsPath)).matchAll(/^## Post (\d{3})\s*\n([\s\S]*?)(?=^## Post \d{3}\s*$|(?![\s\S]))/gm)) captions.set(m[1], m[2].trim());
  const rows = (await readText(tsvPath)).split('\n').slice(1).map((l) => l.split('\t')).filter((c) => /^\d+$/.test((c[0] || '').trim()));
  for (const c of rows) {
    const n = c[0].trim().padStart(3, '0');
    if (legacyPosted.has(n)) continue;
    const img = join(imgDir, `pietro-quote-${n}.png`);
    const caption = captions.get(n) || '';
    if (!await exists(img) || !caption) { console.error(`quote ${n} skipped: ${!caption ? `no "## Post ${n}" caption in linkedin-posts.md` : `no image (run: node renderer/quote.mjs --ids ${Number(n)})`}`); continue; }
    const id = `quote:${n}`;
    assets.push({
      asset_id: id, type: 'quote', kind: 'image', date: '', slug: `pietro-quote-${n}`, number: Number(n),
      title: c[1] || `Quote ${n}`, caption, media_path: img, cover_path: img, thumb_rel: '',
    });
  }
  return assets;
}

const byDate = (a, b) => (b.date.localeCompare(a.date)) || a.asset_id.localeCompare(b.asset_id);
// The same file may be indexed through the ~/mydrive link or the full Drive path: compare from pietro-works-env/ on.
const inEnv = (p) => p.slice(p.lastIndexOf('/pietro-works-env/') + 1);
const under = (dir) => (a) => inEnv(a.media_path).startsWith(`${inEnv(dir)}/`);

/** Re-index one delivered folder without scanning the rest. Used by deliver. */
export async function indexFolder(typeId, dir) {
  const type = postType(typeId);
  await mkdir(THUMBS_DIR, { recursive: true });
  const fresh = await TO_ASSETS[type.id](type, dir);
  if (!fresh.length) throw new Error(`nothing to index in ${dir}`);
  await pool(fresh, (a) => thumb(a, false));
  const rest = JSON.parse(await readFile(ASSETS_PATH, 'utf8').catch(absent('[]'))).filter((a) => !under(dir)(a));
  await writeJsonAtomic(ASSETS_PATH, [...rest, ...fresh].sort(byDate));
  return fresh;
}

async function main() {
  const t0 = Date.now();
  const drive = arg('--drive', DEFAULT_DRIVE);
  const queue = join(drive, 'pietro-works-env/queue');
  await stat(queue);   // Drive not mounted: stop here and leave the last good index alone
  await mkdir(THUMBS_DIR, { recursive: true });
  let previous = []; let readable = true;
  try { previous = JSON.parse(await readFile(ASSETS_PATH, 'utf8').catch(absent('[]'))); } catch (e) { console.error(`the last index is unreadable, starting fresh: ${e.message}`); readable = false; }
  let kept = 0;
  const orPrevious = async (label, mine, read) => {
    try { return await read(); } catch (e) {
      const old = previous.filter(mine); kept += old.length;
      console.error(`could not read ${label}: ${e.message}; ${old.length ? `kept its ${old.length} previous entries` : 'it is not in the index'}`);
      return old;
    }
  };
  const assets = [];
  for (const type of POST_TYPES) {
    assets.push(...await orPrevious(type.queueDir, (a) => a.type === type.id, async () => {
      const unreadable = [];
      const dirs = await folders(type, queue, async (day, read) => {
        let found = [];
        unreadable.push(...await orPrevious(day, under(day), async () => { found = await read(); return []; }));
        return found;
      });
      return [...unreadable, ...(await pool(dirs, (dir) => orPrevious(dir, under(dir), () => TO_ASSETS[type.id](type, dir)))).flat()];
    }));
  }
  assets.push(...await orPrevious('the quote library', (a) => a.type === 'quote', () => scanQuotes(drive)));
  const force = process.argv.includes('--force');
  const thumbs = { built: 0, fresh: 0, none: 0, failed: 0 };
  for (const r of await pool(assets, (a) => thumb(a, force))) thumbs[r] += 1;
  // A deliver that finished while this scan ran has already added its post: keep it.
  const before = new Map(previous.map((a) => [a.asset_id, JSON.stringify(a)]));
  for (const a of readable ? JSON.parse(await readFile(ASSETS_PATH, 'utf8').catch(absent('[]'))) : []) {
    if (before.get(a.asset_id) === JSON.stringify(a)) continue;
    const i = assets.findIndex((x) => x.asset_id === a.asset_id);
    if (i < 0) assets.push(a); else assets[i] = a;
  }
  assets.sort(byDate);
  await writeJsonAtomic(ASSETS_PATH, assets);
  const byType = assets.reduce((m, a) => ((m[a.type] = (m[a.type] || 0) + 1), m), {});
  console.log(`wrote ${assets.length} assets -> ${ASSETS_PATH}`);
  console.log(`by type: ${JSON.stringify(byType)}`);
  console.log(`thumbnails: ${thumbs.built} built, ${thumbs.fresh} up to date, ${thumbs.failed} failed; ${kept} entries kept from the last scan; ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
