#!/usr/bin/env node
/**
 * tutorial.mjs — render the Pietro tutorial card (tutorial.html) headless to a 2160 PNG.
 *
 * The tutorial template has no server-side render path; it exports in the browser via the
 * html-to-image library and a "download PNG" button (pixelRatio 2 -> 2160). This driver
 * serves the template over HTTP (html-to-image refuses file://), injects a spec into the
 * page's global `state`, calls the template's own render(), then runs the same html-to-image
 * export and writes the PNG. Same CDP + static-server approach as the news/slides renderers.
 *
 * Usage:
 *   node render.mjs --spec <spec.json> --root <dir> --out <out.png> [--chrome <path>]
 *
 * spec.json: {
 *   top, bot, size:'s'|'m'|'l', shape:'rect'|'circle', radius, hsize, scrim, blur,
 *   bg: "<path rel to root>",
 *   hConn: { "<row>-<col>": { t:'arrow'|'line'|'dashed'|'x'|'plus'|'num'|'none', dir:'fwd'|'back', n:'<badge text for num>' } }  // gap AFTER column <col> in row <row>; absent = forward arrow
 *   vConn: { "<col>": { t:..., dir:'up'|'down', n } }  // between top and bottom row, only where both rows share the column; absent = none
 *   text: { tbLeft, tbRight, eyebrow, headline(html with <span class=accent>), idName, idRole, idCta },
 *   cells: [ { key:"0-0", img:"<path rel to root>", num, name, sub, tf?:{z:1..3, px, py} }, ... ]   // tf = zoom and pan inside the frame; absent = fit
 * }
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startStaticServer } from './lib/chrome.mjs';

const TEMPLATE_DIR = dirname(fileURLToPath(import.meta.url));
const OUT_SIDE = 2160;

function parseArgs() {
  const a = process.argv.slice(2); const o = { spec: null, root: null, out: null, chrome: null };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--spec') o.spec = a[++i];
    else if (a[i] === '--root') o.root = a[++i];
    else if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--chrome') o.chrome = a[++i];
    else throw new Error(`Unknown argument: ${a[i]}`);
  }
  if (!o.spec || !o.root || !o.out) throw new Error('Required: --spec, --root, --out');
  return o;
}
async function evalP(page, expression) {
  const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'evaluate failed');
  return r.result?.value;
}
async function dataUrl(p) { const b = await readFile(p); return 'data:image/png;base64,' + b.toString('base64'); }
async function pngSize(p) {
  const b = await readFile(p);
  if (b.toString('ascii', 1, 4) !== 'PNG') throw new Error(`${basename(p)} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

async function main() {
  const o = parseArgs();
  const spec = JSON.parse(await readFile(o.spec, 'utf8'));
  const root = resolve(o.root);

  // resolve images to dataURLs + natural sizes
  const bgUrl = spec.bg ? await dataUrl(join(root, spec.bg)) : '';
  const cells = [];
  for (const c of (spec.cells || [])) {
    const p = join(root, c.img); const sz = await pngSize(p);
    cells.push({ key: c.key, url: await dataUrl(p), w: sz.w, h: sz.h, num: c.num || '', name: c.name || '', sub: c.sub || '', tf: c.tf || null });
  }

  const server = await startStaticServer(TEMPLATE_DIR);
  const chrome = await launchChrome({ chrome: o.chrome, args: ['--force-device-scale-factor=1'], timeout: 120000 });
  try {
    const page = await chrome.openPage(`${server.url}/tutorial.html`, { width: 1200, height: 1200, deviceScaleFactor: 1 });
    // wait for the template's globals + the html-to-image lib + fonts
    await evalP(page, `(async()=>{ for(let i=0;i<200 && (typeof render!=='function' || typeof htmlToImage==='undefined'); i++){ await new Promise(r=>setTimeout(r,50)); } await (document.fonts?document.fonts.ready:Promise.resolve()); })()`);

    // PACS0010 — spec levers must match prompts/GENERATORS.md — AGENTS.md (known sites, not exhaustive)
    const inject = {
      top: spec.top, bot: spec.bot, size: spec.size || 's', shape: spec.shape || 'rect',
      radius: spec.radius != null ? spec.radius : 16, hsize: spec.hsize || 52,
      scrim: spec.scrim != null ? spec.scrim : 60, blur: spec.blur != null ? spec.blur : 0,
      text: spec.text || {}, bg: bgUrl, cells,
      hConn: spec.hConn || null, vConn: spec.vConn || null,
    };
    await evalP(page, `(() => {
      const s = ${JSON.stringify(inject)};
      state.top = s.top; state.bot = s.bot; state.size = s.size; state.shape = s.shape;
      state.radius = s.radius; state.hsize = s.hsize; state.scrim = s.scrim; state.blur = s.blur;
      state.images = {}; state.cap = {}; state.dim = {}; state.tf = {};
      for (const c of s.cells) { state.images[c.key] = c.url; state.dim[c.key] = { w: c.w, h: c.h }; state.tf[c.key] = c.tf ? { z: c.tf.z || 1, px: c.tf.px || 0, py: c.tf.py || 0 } : { z: 1, px: 0, py: 0 }; state.cap[c.key] = { num: c.num, name: c.name, sub: c.sub }; }
      if (s.hConn) state.hConn = s.hConn;
      if (s.vConn) state.vConn = s.vConn;
      state.text = s.text;
      if (typeof restoreText === 'function') restoreText();
      const hl = document.getElementById('headline'); if (hl) hl.style.fontSize = s.hsize + 'px';
      if (s.bg && typeof setBackground === 'function') setBackground(s.bg);
      if (typeof applyBackdropVars === 'function') applyBackdropVars();
      if (typeof refreshSegs === 'function') refreshSegs();
      if (typeof refreshShape === 'function') refreshShape();
      if (typeof refreshPhotoSize === 'function') refreshPhotoSize();
      render();
      return true;
    })()`);

    // wait for every image in the card to finish loading
    await evalP(page, `(async()=>{ const imgs=[...document.querySelectorAll('#tut img')]; await Promise.all(imgs.map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r;}))); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); await new Promise(r=>setTimeout(r,250)); })()`);

    // run the template's own export path (exporting class hides edit chrome), return a dataURL
    const out = await evalP(page, `(async()=>{
      const node = document.getElementById('tut');
      node.classList.add('exporting');
      const canvas = await htmlToImage.toCanvas(node, { width: 1080, height: 1080, pixelRatio: 2, cacheBust: false, style: { transform: 'none' } });
      node.classList.remove('exporting');
      return canvas.toDataURL('image/png');
    })()`);
    if (!out || !out.startsWith('data:image/png')) throw new Error('export did not return a PNG dataURL');
    const buf = Buffer.from(out.split(',')[1], 'base64');
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    if (w !== OUT_SIDE || h !== OUT_SIDE) throw new Error(`export is ${w}x${h}, expected ${OUT_SIDE}`);
    await writeFile(o.out, buf);
    console.log(`wrote ${basename(o.out)} (${w}x${h})`);
  } finally {
    await chrome.close();
    await server.close();
  }
}
main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
