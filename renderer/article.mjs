#!/usr/bin/env node
/**
 * article.mjs — render Pietro article banners through article.html, headless, at 1920x1080.
 *
 * Same approach as news.mjs: a local static server for the template and its assets,
 * headless Chrome driven over CDP, an element-clip screenshot validated to size.
 * Differences from news.mjs: 16:9 canvas at deviceScaleFactor 1 (1920x1080 is the
 * LinkedIn article cover delivery size, so no 2x pass), banner selectors, a deck
 * line instead of a summary, and an optional per-banner kicker label.
 *
 * Usage:
 *   node renderer/article.mjs --banners work/<dir>/banners.json --root work/<dir> --out work/<dir>/banners [--chrome <path>] [--check-fit]
 *
 * banners.json: [{ id, category, headline, highlight, deck, bg, kicker?, headlineSize? }]
 *   bg is a path relative to --root, e.g. "backgrounds/bg-1.png" (1920x1080).
 *   deck may be "" for a headline-only banner.
 *
 * Chrome is resolved from --chrome, then CHROME_BIN, then common locations.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startStaticServer } from './lib/chrome.mjs';

const RENDERER_DIR = dirname(fileURLToPath(import.meta.url));
const OUT_W = 1920;
const OUT_H = 1080;

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { banners: null, root: null, out: null, chrome: null, checkFit: false };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--banners') o.banners = a[++i];
    else if (a[i] === '--root') o.root = a[++i];
    else if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--chrome') o.chrome = a[++i];
    else if (a[i] === '--check-fit') o.checkFit = true;
    else throw new Error(`Unknown argument: ${a[i]}`);
  }
  if (!o.banners || !o.root || !o.out) throw new Error('Required: --banners, --root, --out');
  return o;
}

// Banner layout rules, enforced from measureFit()'s real rendered metrics:
//   headline: 1 or 2 lines (3+ is a hard fail); a sub-96px headline is a soft warn (copy long).
//   deck: 0 lines (empty is allowed), 1 line, or 2 lines with the 2nd at least 40% full.
//   A 3-line deck or a stub 2nd line is a hard fail.
//   stray: no wrapped block (headline or deck) may strand a lone word on a line (shared with news/slides).
function fitVerdict(m) {
  if (!m) return { ok: true, notes: ['no measurement'] };
  const notes = [];
  let hard = false;
  if (m.headlineLines > 2) { notes.push(`headline ${m.headlineLines} lines (max 2)`); hard = true; }
  else if (m.headlineSize != null && m.headlineSize < 96) { notes.push(`headline ${m.headlineSize}px, copy runs long`); }
  if (m.deckLines > 2) { notes.push(`deck ${m.deckLines} lines (max 2)`); hard = true; }
  else if (m.deckLines === 2 && m.deckFill < 40) { notes.push(`deck 2nd line ${m.deckFill}% full (stub, need 40+)`); hard = true; }
  if (m.stray && m.stray.length) { notes.push(`stray word on ${m.stray.join(', ')}`); hard = true; }
  return { ok: !hard, notes };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// mirror article.html render(): escape headline, wrap the exact highlight substring
function headlineHtml(headline, highlight) {
  let html = escapeHtml(headline);
  if (highlight) {
    const esc = escapeHtml(highlight);
    html = html.replace(esc, `<span class="hl">${esc}</span>`);
  }
  return html;
}

// PACS0008 — article.html doubles as an in-browser editor. Its `.dock` is static markup
// (not built by the headless-gated editor IIFE), fixed to the viewport bottom and parked
// at translateY(calc(100% - 14px)), so a 14px sliver of it (the top hairline and the
// grab-handle pill) sits inside the viewport and paints into the element-clip capture.
// The editor JS is headless-gated; this CSS is not, so the render path neutralizes it.
// Injected once per page, before any banner is shot. — AGENTS.md (known sites, not exhaustive)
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

async function newPage(chrome, url) {
  // deviceScaleFactor 1: the 1920x1080 canvas IS the delivery size for article covers
  const page = await chrome.openPage(url, { width: OUT_W, height: OUT_H, deviceScaleFactor: 1, scale: 1 });
  await suppressEditorChrome(page);
  // let the template's own loadTSV settle (it reads the header-only article.tsv) and fonts load
  await page('Runtime.evaluate', { expression: `(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,300));})()`, awaitPromise: true });
  return page;
}

async function renderBanner(page, banner, dataUrl) {
  const hlHtml = headlineHtml(banner.headline, banner.highlight);
  const setExpr = `(() => {
    const cat = ${JSON.stringify(banner.category || 'ARTICLE')};
    document.getElementById('catLabel').textContent = cat;
    if (typeof applyCatAccent === 'function') applyCatAccent(cat);
    if (typeof setKicker === 'function') setKicker(${JSON.stringify(banner.kicker || 'ARTICLE')});
    document.getElementById('headline').innerHTML = ${JSON.stringify(hlHtml)};
    document.getElementById('deck').textContent = ${JSON.stringify(banner.deck || '')};
    if (typeof setBackground === 'function') setBackground(${JSON.stringify(dataUrl)});
    // optional per-banner headline cap; set BOTH controls on every banner so a
    // previous banner's override never leaks into the next one (same rule as news.mjs)
    const auto = document.getElementById('autoSize');
    const range = document.getElementById('sizeRange');
    const capOverride = ${JSON.stringify(banner.headlineSize ?? null)};
    if (auto && range) {
      auto.checked = capOverride === null;
      // let the template own the auto-fit cap (HEADLINE_CAP); only override on an explicit headlineSize
      if (capOverride !== null) range.value = capOverride;
      else if (typeof HEADLINE_CAP !== 'undefined') range.value = HEADLINE_CAP;
    }
  })()`;
  await page('Runtime.evaluate', { expression: setExpr });
  await page('Runtime.evaluate', {
    expression: `(async()=>{await document.fonts.ready; if(typeof fitHeadline==='function') fitHeadline(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`,
    awaitPromise: true,
  });
  const measured = await page('Runtime.evaluate', {
    expression: `(typeof measureFit === 'function') ? measureFit() : null`,
    returnByValue: true,
  });
  return measured.result.value;
}

async function shoot(page, outPath) {
  const b = await page('Runtime.evaluate', {
    expression: `(()=>{const r=document.getElementById('banner').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})()`,
    returnByValue: true,
  });
  const { x, y, width, height } = b.result.value;
  const shot = await page('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, clip: { x, y, width, height, scale: 1 } });
  const buf = Buffer.from(shot.data, 'base64');
  if (buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('capture is not a PNG');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== OUT_W || h !== OUT_H) throw new Error(`${basename(outPath)} is ${w}x${h}, expected ${OUT_W}x${OUT_H}`);
  await writeFile(outPath, buf);
}

async function main() {
  const opts = parseArgs();
  const banners = JSON.parse(await readFile(opts.banners, 'utf8'));
  await mkdir(opts.out, { recursive: true });

  // the template fetches a relative article.tsv on load; a header-only stub keeps it quiet
  const stub = join(RENDERER_DIR, 'article.tsv');
  try { await access(stub); } catch { await writeFile(stub, 'id\tcategory\theadline\thighlight\tdeck\tkicker\n'); }

  const server = await startStaticServer(RENDERER_DIR);
  const chrome = await launchChrome({ chrome: opts.chrome });

  let fitFails = 0;
  try {
    const page = await newPage(chrome, `${server.url}/article.html`);
    for (const banner of banners) {
      const bgBuf = await readFile(join(opts.root, banner.bg));
      const dataUrl = `data:image/png;base64,${bgBuf.toString('base64')}`;
      const m = await renderBanner(page, banner, dataUrl);
      const out = join(opts.out, `banner-${banner.id}.png`);
      await shoot(page, out);
      const v = fitVerdict(m);
      const detail = m ? `h=${m.headlineLines}L@${m.headlineSize}px d=${m.deckLines}L/${m.deckFill}%` : 'nomeasure';
      console.log(`wrote ${basename(out)}  [fit ${v.ok ? 'ok' : 'FAIL'}] ${detail}${v.notes.length ? '  ' + v.notes.join('; ') : ''}`);
      if (!v.ok) fitFails += 1;
    }
  } finally {
    await chrome.close();
    await server.close();
  }

  if (fitFails > 0) {
    console.log(`fit: ${fitFails} banner(s) failed the layout rule (headline <=2 lines; deck <=2 lines, no stub 2nd line; no stray word alone on a line)`);
    if (opts.checkFit) process.exit(1);
  }
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
