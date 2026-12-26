#!/usr/bin/env node
/**
 * quote.mjs — render Pietro quote cards (quote.html) headless to 2160x2160 PNGs.
 *
 * Replaces the pietro.works quote repo's tools/export-quote-images.mjs inside the dispatch
 * pipeline: no hash pin on the tsv, no 180-row cap, the tsv is an argument, and the output
 * is named pietro-quote-NNN.png so tools/scan-assets.mjs (scanQuotes) picks it up unchanged.
 *
 * Usage:
 *   node renderer/quote.mjs [--out <dir>] [--tsv <quotes.tsv>] [--ids all|1-5,9] [--force] [--batch 30] [--chrome <path>] [--theme light|dark]
 *
 * --theme dark (default since 2026-12-21) renders quote.dark.html (2027 dark, banner tokens); light renders quote.html (legacy, quotes 001-082).
 *
 * --out defaults to pietro-works-env/assets/linkedin-images-2160, the library Studio scans.
 *
 * quotes.tsv: header row, then `id<TAB>quote<TAB>highlight`. Default tsv is the quote library at
 * ../quotes/quotes.tsv (this repo; moved from pietro.works on 2026-12-21). The page is served from this folder with /quotes.tsv
 * mapped to the chosen file, so quote.html itself is unchanged from the quote generator.
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startStaticServer } from './lib/chrome.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TSV = resolve(HERE, '../quotes/quotes.tsv');
// PACS0009 — the library scanQuotes indexes; rendering anywhere else never reaches Studio — AGENTS.md (known sites, not exhaustive)
const DEFAULT_OUT = resolve(HERE, '../../../assets/linkedin-images-2160');
const SIDE = 1080;
const OUT_SIDE = 2160;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { out: DEFAULT_OUT, tsv: DEFAULT_TSV, ids: 'all', force: false, chrome: null, batch: 30, theme: 'dark' };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--tsv') o.tsv = resolve(a[++i]);
    else if (a[i] === '--ids') o.ids = a[++i];
    else if (a[i] === '--force') o.force = true;
    else if (a[i] === '--chrome') o.chrome = a[++i];
    else if (a[i] === '--batch') o.batch = Number(a[++i]);
    else if (a[i] === '--theme') o.theme = a[++i];
    else throw new Error(`Unknown argument: ${a[i]}`);
  }
  if (!['light', 'dark'].includes(o.theme)) throw new Error(`--theme must be light or dark, got ${o.theme}`);
  return o;
}

async function readQuotes(tsv) {
  const rows = (await readFile(tsv, 'utf8')).trim().split('\n').slice(1).map((l) => l.split('\t'));
  return rows.map(([id, quote, highlight], index) => ({ id: (id || '').trim(), quote: quote || '', highlight: highlight || '', index }));
}

function pickIds(spec, quotes) {
  if (spec === 'all') return quotes;
  const want = new Set();
  for (const part of spec.split(',')) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`Invalid --ids segment: ${part}`);
    for (let n = Number(m[1]); n <= Number(m[2] || m[1]); n += 1) want.add(String(n).padStart(3, '0'));
  }
  const found = quotes.filter((q) => want.has(q.id.padStart(3, '0')));
  const missing = [...want].filter((w) => !found.some((q) => q.id.padStart(3, '0') === w));
  if (missing.length) throw new Error(`Not in tsv: ${missing.join(', ')}`);
  return found;
}

async function waitFor(page, expr, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const r = await page('Runtime.evaluate', { expression: `Boolean(${expr})`, returnByValue: true });
    if (r.result?.value === true) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${expr.replace(/\s+/g, ' ').trim()}`);
}

const settle = `(async () => { await document.fonts.ready; if (typeof fitQuote === 'function') fitQuote(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); })()`;

async function createPage(chrome, url, total) {
  const page = await chrome.openPage(url, { width: SIDE, height: SIDE, deviceScaleFactor: 2, scale: 1 });
  await waitFor(page, `document.readyState === 'complete' && document.querySelector('#quoteNumInput') && document.querySelector('#qIndex') && document.querySelector('#quote') && document.querySelector('#totalCount') && document.querySelector('#totalCount').textContent.trim() === '/ ${total}'`, 30000);
  await page('Runtime.evaluate', { expression: settle, awaitPromise: true });
  return page;
}

async function renderOne(page, q) {
  await page('Runtime.evaluate', { expression: `(() => { const i = document.querySelector('#quoteNumInput'); i.value = '${q.index + 1}'; i.dispatchEvent(new Event('change', { bubbles: true })); })()` });
  await waitFor(page, `document.querySelector('#qIndex').textContent.includes('${q.id.padStart(3, '0')}')`, 10000);
  await page('Runtime.evaluate', { expression: settle, awaitPromise: true });
}

async function pngSize(path) {
  const b = await readFile(path);
  if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') throw new Error(`${path} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
const validOutput = async (p) => { try { const s = await pngSize(p); return s.w === OUT_SIDE && s.h === OUT_SIDE; } catch { return false; } };

async function shoot(page, outPath) {
  const b = await page('Runtime.evaluate', { expression: `(() => { const r = document.querySelector('#quote').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`, returnByValue: true });
  const { x, y, width, height } = b.result.value;
  const shot = await page('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, clip: { x, y, width, height, scale: 1 } });
  const tmp = `${outPath}.tmp`;
  await writeFile(tmp, Buffer.from(shot.data, 'base64'));
  const s = await pngSize(tmp);
  if (s.w !== OUT_SIDE || s.h !== OUT_SIDE) { await unlink(tmp).catch(() => {}); throw new Error(`${outPath} rendered ${s.w}x${s.h}, expected ${OUT_SIDE}x${OUT_SIDE}`); }
  await rename(tmp, outPath);
}

async function main() {
  const o = parseArgs();
  const all = await readQuotes(o.tsv);
  const todo = pickIds(o.ids, all);
  const out = resolve(o.out);
  await mkdir(out, { recursive: true });
  const server = await startStaticServer(HERE, { '/quotes.tsv': o.tsv });
  let wrote = 0, skipped = 0;
  try {
    for (let i = 0; i < todo.length; i += o.batch) {
      const chrome = await launchChrome({ chrome: o.chrome, timeout: 30000 });
      try {
        const page = await createPage(chrome, `${server.url}/${o.theme === 'dark' ? 'quote.dark.html' : 'quote.html'}`, all.length);
        for (const q of todo.slice(i, i + o.batch)) {
          const id = q.id.padStart(3, '0');
          // PACS0009 — pietro-quote-NNN.png is the name scanQuotes keys on — AGENTS.md (known sites, not exhaustive)
          const dest = join(out, `pietro-quote-${id}.png`);
          if (!o.force && await validOutput(dest)) { skipped += 1; console.log(`skip ${id}`); continue; }
          await renderOne(page, q); await shoot(page, dest); wrote += 1; console.log(`wrote ${id}`);
        }
      } finally { await chrome.close(); }
    }
  } finally { await server.close(); }
  console.log(`done wrote=${wrote} skipped=${skipped} out=${out}`);
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
