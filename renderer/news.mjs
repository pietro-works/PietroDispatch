#!/usr/bin/env node
/**
 * news.mjs — render Pietro Dispatch cards through news.html, headless, at 2160.
 *
 * Adapted from tools/export-quote-images.mjs (the quote exporter). Same approach:
 * a local static server for the template and its assets, headless Chrome driven
 * over CDP at deviceScaleFactor 2, an element-clip screenshot validated to 2160.
 * Differences: news selectors, and each card's fields and background are injected
 * directly by calling the template's own functions, since the news template never
 * had a background step.
 *
 * Usage:
 *   node renderer/news.mjs --cards work/<date>/cards.json --root work/<date> --out work/<date>/cards [--chrome <path>]
 *
 * cards.json: [{ id, category, headline, highlight, summary, bg }]
 *   bg is a path relative to --root, e.g. "backgrounds/bg-01-1.png".
 *
 * Chrome is resolved from --chrome, then CHROME_BIN, then common locations.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startStaticServer } from './lib/chrome.mjs';

const RENDERER_DIR = dirname(fileURLToPath(import.meta.url));
const SIDE = 1080;
const OUT_SIDE = 2160;

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { cards: null, root: null, out: null, chrome: null, checkFit: false, month: null, year: null };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--cards') o.cards = a[++i];
    else if (a[i] === '--root') o.root = a[++i];
    else if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--chrome') o.chrome = a[++i];
    else if (a[i] === '--check-fit') o.checkFit = true;
    else if (a[i] === '--month') o.month = a[++i];
    else if (a[i] === '--year') o.year = a[++i];
    else throw new Error(`Unknown argument: ${a[i]}`);
  }
  if (!o.cards || !o.root || !o.out) throw new Error('Required: --cards, --root, --out');
  return o;
}

// Layout rules (set 2026-07-17), enforced from measureFit()'s real rendered metrics:
//   headline: 1 or 2 lines (3+ is a hard fail); a sub-56px headline is a soft warn (copy long).
//   summary: exactly 2 lines, second line 75-99% full (1 line, 3+ lines, or a stubby 2nd line fail).
//   stray: no wrapped block (headline or summary) may strand a lone word on a line (shared with slides/article).
function fitVerdict(m) {
  if (!m) return { ok: true, notes: ['no measurement'] };
  const notes = [];
  let hard = false;
  if (m.headlineLines > 2) { notes.push(`headline ${m.headlineLines} lines (max 2)`); hard = true; }
  else if (m.headlineSize != null && m.headlineSize < 56) { notes.push(`headline ${m.headlineSize}px, copy runs long`); }
  if (m.headlineOverflow > 1) { notes.push(`headline overflows its column by ${m.headlineOverflow}px (keepHighlight phrase too wide, set headlineSize)`); hard = true; }
  if (m.summaryLines !== 2) { notes.push(`summary ${m.summaryLines} lines (need exactly 2)`); hard = true; }
  else if (m.summaryFill < 75) { notes.push(`summary 2nd line ${m.summaryFill}% full (need 75-99)`); hard = true; }
  if (m.stray && m.stray.length) { notes.push(`stray word on ${m.stray.join(', ')}`); hard = true; }
  return { ok: !hard, notes };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// mirror news.html render(): escape headline, wrap the exact highlight substring
function headlineHtml(headline, highlight, keepTogether = false) {
  let html = escapeHtml(headline);
  if (highlight) {
    const esc = escapeHtml(highlight);
    html = html.replace(esc, `<span class="hl"${keepTogether ? ' style="white-space:nowrap"' : ''}>${esc}</span>`);
  }
  return html;
}

// PACS0008 — news.html doubles as an in-browser editor. Its `.dock` is static markup
// (not built by the headless-gated editor IIFE), fixed to the viewport bottom and parked
// at translateY(calc(100% - 14px)), so a 14px sliver of it (the top hairline and the
// grab-handle pill) sits inside the viewport and paints into the element-clip capture.
// The editor JS is headless-gated; this CSS is not, so the render path neutralizes it.
// Injected once per page, before any card is shot. — AGENTS.md (known sites, not exhaustive)
async function suppressEditorChrome(page) {
  await page('Runtime.evaluate', {
    expression: `(()=>{
      const s = document.createElement('style');
      s.id = 'render-no-editor-chrome';
      s.textContent = '.dock{display:none!important}';
      document.head.appendChild(s);
      return !!document.getElementById('render-no-editor-chrome');
    })()`,
    returnByValue: true,
  });
}

// news.html stamps the card's footer month/year from the RENDER machine's clock
// (currentMonthLabel/currentYearLabel, once at init). That is right for a fresh run and
// wrong for a re-render: re-shooting a past delivery to fix a defect would silently
// restamp it with today's month. --month/--year pin the footer to the delivery's own
// date. Applied after load, and the driver never calls the template's render(), which is
// the only other place the footer is re-stamped.
async function pinFooterDate(page, month, year) {
  if (!month && !year) return;
  const expr = `(()=>{
    ${month ? `document.getElementById('src').textContent = ${JSON.stringify(month)};` : ''}
    ${year ? `document.getElementById('date').textContent = ${JSON.stringify(year)};` : ''}
    return document.getElementById('src').textContent + ' ' + document.getElementById('date').textContent;
  })()`;
  const r = await page('Runtime.evaluate', { expression: expr, returnByValue: true });
  console.log(`footer pinned to: ${r.result.value}`);
}

async function newPage(chrome, url, opts = {}) {
  const page = await chrome.openPage(url, { width: SIDE, height: SIDE, deviceScaleFactor: 2, scale: 1 });
  await suppressEditorChrome(page);
  // let the template's own loadTSV settle (it reads the header-only news.tsv) and fonts load
  await page('Runtime.evaluate', { expression: `(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,300));})()`, awaitPromise: true });
  await pinFooterDate(page, opts.month, opts.year);
  return page;
}

async function renderCard(page, card, dataUrl) {
  const hlHtml = headlineHtml(card.headline, card.highlight, card.keepHighlight === true);
  const setExpr = `(() => {
    const cat = ${JSON.stringify(card.category || 'NEWS')};
    document.getElementById('catLabel').textContent = cat;
    if (typeof applyCatAccent === 'function') applyCatAccent(cat);
    document.getElementById('headline').innerHTML = ${JSON.stringify(hlHtml)};
    document.getElementById('summary').textContent = ${JSON.stringify(card.summary || '')};
    if (typeof setBackground === 'function') setBackground(${JSON.stringify(dataUrl)});
    // optional per-card headline cap. fitHeadline() reads the auto checkbox and the
    // range, so set BOTH on every card: this page renders the whole run, and leaving
    // a previous card's override in place would silently resize the next one.
    const auto = document.getElementById('autoSize');
    const range = document.getElementById('sizeRange');
    const capOverride = ${JSON.stringify(card.headlineSize ?? null)};
    if (auto && range) {
      auto.checked = capOverride === null;
      if (capOverride !== null) range.value = capOverride;
      else range.value = 96;
    }
  })()`;
  await page('Runtime.evaluate', { expression: setExpr });
  await page('Runtime.evaluate', {
    expression: `(async()=>{await document.fonts.ready; if(typeof fitHeadline==='function') fitHeadline(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`,
    awaitPromise: true,
  });
  const measured = await page('Runtime.evaluate', {
    // headlineOverflow: a nowrap highlight can run past the column without adding a line
    expression: `(() => { if (typeof measureFit !== 'function') return null; const h = document.getElementById('headline'); return { ...measureFit(), headlineOverflow: h.scrollWidth - h.clientWidth }; })()`,
    returnByValue: true,
  });
  return measured.result.value;
}

async function shoot(page, outPath) {
  const b = await page('Runtime.evaluate', {
    expression: `(()=>{const r=document.getElementById('news').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})()`,
    returnByValue: true,
  });
  const { x, y, width, height } = b.result.value;
  const shot = await page('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, clip: { x, y, width, height, scale: 1 } });
  const buf = Buffer.from(shot.data, 'base64');
  if (buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('capture is not a PNG');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== OUT_SIDE || h !== OUT_SIDE) throw new Error(`${basename(outPath)} is ${w}x${h}, expected ${OUT_SIDE}x${OUT_SIDE}`);
  await writeFile(outPath, buf);
}

async function main() {
  const opts = parseArgs();
  const cards = JSON.parse(await readFile(opts.cards, 'utf8'));
  await mkdir(opts.out, { recursive: true });

  // the template fetches a relative news.tsv on load; a header-only stub keeps it quiet
  const stub = join(RENDERER_DIR, 'news.tsv');
  try { await access(stub); } catch { await writeFile(stub, 'id\tcategory\theadline\thighlight\tsummary\tsource\tdate\n'); }

  const server = await startStaticServer(RENDERER_DIR);
  const chrome = await launchChrome({ chrome: opts.chrome });

  let fitFails = 0;
  try {
    const page = await newPage(chrome, `${server.url}/news.html`, { month: opts.month, year: opts.year });
    for (const card of cards) {
      const bgBuf = await readFile(join(opts.root, card.bg));
      const dataUrl = `data:image/png;base64,${bgBuf.toString('base64')}`;
      const m = await renderCard(page, card, dataUrl);
      const out = join(opts.out, `post-${card.id}.png`);
      await shoot(page, out);
      const v = fitVerdict(m);
      const detail = m ? `h=${m.headlineLines}L@${m.headlineSize}px s=${m.summaryLines}L/${m.summaryFill}%` : 'nomeasure';
      console.log(`wrote ${basename(out)}  [fit ${v.ok ? 'ok' : 'FAIL'}] ${detail}${v.notes.length ? '  ' + v.notes.join('; ') : ''}`);
      if (!v.ok) fitFails += 1;
    }
  } finally {
    await chrome.close();
    await server.close();
  }

  if (fitFails > 0) {
    console.log(`fit: ${fitFails} card(s) failed the layout rule (headline <=2 lines; summary exactly 2 lines, 2nd line 75-99% full; no stray word alone on a line)`);
    if (opts.checkFit) process.exit(1);
  }
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
