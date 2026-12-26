#!/usr/bin/env node
/**
 * slides.mjs — render Pietro.works slide decks through slides.html, headless, at 2160,
 * then stitch the slides into a square LinkedIn-ready PDF. Same CDP + static-server
 * approach as news.mjs; the difference is per-slide card types (A/B/C/contact) injected
 * by calling the template's renderSlide(slide, topic), and a printToPDF pass at the end.
 *
 * Usage:
 *   node renderer/slides.mjs --deck work/<date>/slides.json --root work/<date> --out work/<date>/slides [--pdf work/<date>/slides.pdf] [--chrome <path>] [--check-fit]
 *
 *   --check-fit reads slides.html's measureFit() per card and prints a per-card fit line
 *   (hl=<n>L t=<n>L). It flags [fit FAIL] when the .grad accent spans >2 lines, any title/hero
 *   breaks past 2 lines, or a wrapped block strands a lone word, and makes the run exit non-zero
 *   if any card fails. Without the flag the run still writes every PNG and the PDF, then prints
 *   a one-line failed-card count.
 *
 * slides.json: { "topic": "FILENAME.MD", "slides": [ { "id":"01", "type":"A", ...fields, "bg":"backgrounds/bg-01.png" }, ... ] }
 *   For type C use "bgTop" and "bgBot" instead of "bg". bg paths are relative to --root.
 *   Missing backgrounds fall back to the template's brand placeholder.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startStaticServer } from './lib/chrome.mjs';

const RENDERER_DIR = dirname(fileURLToPath(import.meta.url));
const SIDE = 1080;
const OUT_SIDE = 2160;

function parseArgs() {
  const a = process.argv.slice(2); const o = { deck: null, root: null, out: null, pdf: null, chrome: null, checkFit: false };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--deck') o.deck = a[++i];
    else if (a[i] === '--root') o.root = a[++i];
    else if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--pdf') o.pdf = a[++i];
    else if (a[i] === '--chrome') o.chrome = a[++i];
    else if (a[i] === '--check-fit') o.checkFit = true;
    else throw new Error(`Unknown argument: ${a[i]}`);
  }
  if (!o.deck || !o.root || !o.out) throw new Error('Required: --deck, --root, --out');
  if (!o.pdf) o.pdf = join(o.out, 'slides.pdf');
  return o;
}

// Disposition rule (set 2026-07-20), enforced from measureFit()'s real rendered metrics.
// Named fitVerdict to match news.mjs/article.mjs (uniform contract across the three drivers):
//   .grad hl accent: at most SLIDE_MAXLINES visual lines (3+ is a hard fail).
//   title/hero: at most SLIDE_MAXLINES visual lines (a wrapped title/hero past 2 is a hard fail).
//   stray: no wrapped block (title, hero, C before/after, A step) may strand a lone word on a line.
// The slides renderer has no auto-fit, so a fail means the copy or the hardcoded <br> breaks
// need a redistribute in slides.json; this only detects it.
const SLIDE_MAXLINES = 2;
function fitVerdict(m) {
  if (!m) return { ok: true, notes: ['no measurement'] };
  const notes = [];
  let hard = false;
  if (m.hlLines > SLIDE_MAXLINES) { notes.push(`hl accent ${m.hlLines} lines (max ${SLIDE_MAXLINES})`); hard = true; }
  if (m.titleMax > SLIDE_MAXLINES) { notes.push(`title/hero ${m.titleMax} lines (max ${SLIDE_MAXLINES})`); hard = true; }
  if (m.stray && m.stray.length) { notes.push(`stray word on ${m.stray.join(', ')}`); hard = true; }
  return { ok: !hard, notes };
}
async function attach(chrome,url,metrics){
  const page=await chrome.openPage(url,metrics);
  await page('Runtime.evaluate',{expression:`(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,300));})()`,awaitPromise:true});
  return page;
}
async function dataUrl(p){const b=await readFile(p);return 'data:image/png;base64,'+b.toString('base64');}
async function shoot(page,outPath){
  const b=await page('Runtime.evaluate',{expression:`(()=>{const r=document.getElementById('slide').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})()`,returnByValue:true});
  const{x,y,width,height}=b.result.value;
  const shot=await page('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false,clip:{x,y,width,height,scale:1}});
  const buf=Buffer.from(shot.data,'base64');
  const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20);
  if(w!==OUT_SIDE||h!==OUT_SIDE)throw new Error(`${basename(outPath)} is ${w}x${h}, expected ${OUT_SIDE}`);
  await writeFile(outPath,buf);
}
async function main(){
  const o=parseArgs();
  const deck=JSON.parse(await readFile(o.deck,'utf8'));
  await mkdir(o.out,{recursive:true});
  const server=await startStaticServer(RENDERER_DIR);
  const chrome=await launchChrome({chrome:o.chrome});
  let fitFails=0;
  try{
    const page=await attach(chrome,`${server.url}/slides.html`,{width:SIDE,height:SIDE,deviceScaleFactor:2,scale:1});
    for(const sl of deck.slides){
      const s={...sl};
      // only a real relative path is read from disk; data URLs pass through inline and
      // numeric placeholder indices stay numbers for the template's brand gradients
      const inline=(v)=>typeof v==='string'&&!v.startsWith('data:');
      if(inline(s.bg)) s.bg=await dataUrl(join(o.root,s.bg));
      if(inline(s.bgTop)) s.bgTop=await dataUrl(join(o.root,s.bgTop));
      if(inline(s.bgBot)) s.bgBot=await dataUrl(join(o.root,s.bgBot));
      await page('Runtime.evaluate',{expression:`window.renderSlide(${JSON.stringify(s)}, ${JSON.stringify(deck.topic||'')})`});
      await page('Runtime.evaluate',{expression:`(async()=>{
        await document.fonts.ready;
        const els=[...document.querySelectorAll('.s-photo,.s-half'),...document.querySelectorAll('img')];
        const urls=[];
        for(const e of els){ if(e.tagName==='IMG'){ if(e.src) urls.push(e.src); } else { const m=getComputedStyle(e).backgroundImage.match(/url\\(["']?([^"')]+)["']?\\)/); if(m) urls.push(m[1]); } }
        await Promise.all(urls.map(u=>new Promise(r=>{const i=new Image();i.onload=i.onerror=r;i.src=u;})));
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      })()`,awaitPromise:true});
      const out=join(o.out,`post-${s.id}.png`);
      const measured=await page('Runtime.evaluate',{expression:`(typeof measureFit==='function')?measureFit():null`,returnByValue:true});
      const m=measured.result.value;
      await shoot(page,out);
      const v=fitVerdict(m);
      const detail=m?`hl=${m.hlLines}L t=${m.titleMax}L`:'nomeasure';
      console.log('wrote '+basename(out)+`  [fit ${v.ok?'ok':'FAIL'}] ${detail}${v.notes.length?'  '+v.notes.join('; '):''}`);
      if(!v.ok) fitFails+=1;
    }
    // stitch a square PDF from the rendered slides, via the same Chrome
    const imgs=deck.slides.map(s=>`post-${s.id}.png`);
    const pdfHtml=`<!doctype html><meta charset=utf-8><style>@page{size:1080px 1080px;margin:0}*{margin:0}img{width:1080px;height:1080px;display:block;page-break-after:always}</style>`+imgs.map(f=>`<img src="${f}">`).join('');
    await writeFile(join(o.out,'_pdf.html'),pdfHtml);
    const pdfServer=await startStaticServer(o.out);
    try{
      const pp=await attach(chrome,`${pdfServer.url}/_pdf.html`);
      await pp('Runtime.evaluate',{expression:`(async()=>{await Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r;})));await new Promise(r=>setTimeout(r,200));})()`,awaitPromise:true});
      const pdf=await pp('Page.printToPDF',{paperWidth:11.25,paperHeight:11.25,marginTop:0,marginBottom:0,marginLeft:0,marginRight:0,printBackground:true,preferCSSPageSize:true});
      await writeFile(o.pdf,Buffer.from(pdf.data,'base64'));
      console.log('wrote '+basename(o.pdf)+` (${imgs.length} pages)`);
    } finally { await rm(join(o.out,'_pdf.html'),{force:true}); await pdfServer.close(); }
  } finally {
    await chrome.close();
    await server.close();
  }
  if(fitFails>0){
    console.log(`fit: ${fitFails} card(s) broke the disposition rule (hl accent <=2 lines; no title/hero >2 lines; no stray word alone on a line)`);
    if(o.checkFit) process.exit(1);
  }
}
main().catch(e=>{console.error(e.stack||e.message);process.exit(1);});
