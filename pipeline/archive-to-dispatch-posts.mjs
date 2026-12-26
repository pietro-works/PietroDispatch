#!/usr/bin/env node
/**
 * archive-to-dispatch-posts.mjs — copy a delivered asset into the single unified flat archive
 * at pietro-works-env/dispatch-posts/, using the flat convention:
 *
 *   news card   -> news-NNN.png   (+ news-NNN-b.png for the 2nd variation)
 *                  bg-news-NNN.png (+ -b),  caption-news-NNN.txt (+ -b)
 *   slides deck -> slides-NNN.pdf,  slides-NNN.png (cover),  caption-slides-NNN.txt
 *   article     -> article-NNN.png (+ -b), bg-article-NNN.png (+ -b), caption-article-NNN.txt
 *   tutorial    -> tutorial-NNN.png, bg-tutorial-NNN.png,    caption-tutorial-NNN.txt
 *   fluxogram   -> pietro-fluxo-NNN.png, pietro-fluxo-NNN.json (spec, re-renderable), caption-pietro-fluxo-NNN.txt
 *
 * NNN is the next free integer for that type (max existing + 1), zero-padded to 3, claimed
 * through claimIndex. It COPIES (never moves): the queue folder stays put for Studio to post from.
 * Idempotent: the first archive stamps meta.number into the delivery's meta.json and a re-run
 * reuses it, overwriting <prefix>-NNN.* in place (PACS0006). No valid meta.json, no archive. --dry-run previews.
 * `npm run deliver` calls this for you; run it by hand only on a folder already in the queue.
 *
 * Usage:
 *   node archive-to-dispatch-posts.mjs <delivery-folder> [--type news|slides|article|tutorial|fluxogram] [--archive <dir>] [--dry-run]
 *     <delivery-folder> = a news candidate-NN-slug/ dir, a slides or article <date>-slug/ dir (same shape for fluxogram and tutorial).
 *   Type is auto-detected from the folder contents when not given.
 */
import { readdir, readFile, writeFile, copyFile, mkdir, open, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, basename, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic } from '../tools/atomic-json.mjs';
import { archivePlan, detectType, postType } from './post-types.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// default archive: pietro-works-env/dispatch-posts (three levels up from stack/pietro-dispatch/pipeline)
const DEFAULT_ARCHIVE = resolve(HERE, '..', '..', '..', 'dispatch-posts');

function parseArgs() {
  const a = process.argv.slice(2);
  const o = { folder: null, type: null, archive: DEFAULT_ARCHIVE, dryRun: false };
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--type') o.type = a[++i];
    else if (a[i] === '--archive') o.archive = a[++i];
    else if (a[i] === '--dry-run') o.dryRun = true;
    else if (!o.folder) o.folder = a[i];
    else throw new Error(`unexpected arg: ${a[i]}`);
  }
  if (!o.folder) throw new Error('need a <delivery-folder>');
  return o;
}
const pad = (n) => String(n).padStart(3, '0');
async function scanMax(archive, prefix) {
  await mkdir(archive, { recursive: true });
  const reFile = new RegExp(`^${prefix}-(\\d{3})(?:-b)?\\.`);
  const reLock = new RegExp(`^\\.${prefix}-(\\d{3})\\.lock$`);
  let max = -1;
  for (const f of await readdir(archive)) { const m = f.match(reFile) || f.match(reLock); if (m) max = Math.max(max, Number(m[1])); }
  return max;
}
// PACS0003 — dispatch-posts numbers are claimed atomically: a `.<prefix>-NNN.lock` is created with O_EXCL
// before NNN is taken, so concurrent archivers can never pick the same number and overwrite each other's
// post. The lock also counts toward the max, so a claim in flight is visible — AGENTS.md (known sites, not exhaustive)
export async function claimIndex(archive, prefix) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const nnn = pad(await scanMax(archive, prefix) + 1);
    const lock = join(archive, `.${prefix}-${nnn}.lock`);
    try { const fh = await open(lock, 'wx'); await fh.close(); return { nnn, lock }; }
    catch (e) { if (e.code === 'EEXIST') continue; throw e; }
  }
  throw new Error(`could not claim a free ${prefix} index after 1000 attempts`);
}
export async function releaseIndex(lock) { if (lock) await rm(lock, { force: true }); }

/** The delivery's meta.json, or an error: without it the number has nowhere to live and every re-run would duplicate the post. */
async function readMeta(path) {
  let meta;
  try { meta = JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw new Error(`no valid meta.json, not archived: ${path} (${e.message})`); }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error(`meta.json is not an object, not archived: ${path}`);
  if (meta.number != null && !/^\d{1,3}$/.test(String(meta.number))) throw new Error(`meta.json has a bad number "${meta.number}", not archived: ${path}`);
  return meta;
}

/** The archive renames every image, so the archived spec must name them as they are called there, or it cannot be re-rendered. */
function archivedSpec(text, plan, src) {
  const renamed = new Map(plan);
  let spec;
  try { spec = JSON.parse(text); } catch (e) { throw new Error(`${src} is not valid JSON, not archived: ${e.message}`); }
  const walk = (o) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') walk(v);
      else if (/^(bg|bgTop|bgBot|img)$/.test(k) && typeof v === 'string' && !/^(\/|data:)/.test(v)) o[k] = renamed.get(basename(v)) || v;
    }
  };
  walk(spec);
  return `${JSON.stringify(spec, null, 2)}\n`;
}

/** Copy one delivered folder into the archive. o: { folder, type?, archive?, dryRun? } */
export async function archiveOne(o) {
  const folder = resolve(o.folder);
  const archive = o.archive || DEFAULT_ARCHIVE;
  const names = await readdir(folder);
  const type = o.type ? postType(o.type) : detectType(basename(folder), names);   // PACS0001 — AGENTS.md (known sites, not exhaustive)
  const prefix = type.archivePrefix;
  // PACS0006 — idempotent archive: the assigned number is stamped into the delivery meta.json and a
  // re-archive reuses it, overwriting <prefix>-NNN.* in place instead of minting a duplicate.
  // scan-assets reads the same meta.number for the LinkedIn title — AGENTS.md (known sites, not exhaustive)
  const metaPath = join(folder, 'meta.json');
  const meta = await readMeta(metaPath);
  if (!archivePlan(type, names, '000').length) throw new Error(`nothing to archive from ${folder} (type ${type.id})`);
  const reusing = meta.number != null;
  let nnn; let lock = null;
  if (reusing) { nnn = pad(meta.number); lock = join(archive, `.${prefix}-${nnn}.lock`); }
  else if (o.dryRun) nnn = pad(await scanMax(archive, prefix) + 1);
  else {
    ({ nnn, lock } = await claimIndex(archive, prefix));
    // Stamp before copying: a run that dies halfway is finished by the next one under the same number.
    try { await writeJsonAtomic(metaPath, { ...meta, number: nnn }); } catch (e) { await releaseIndex(lock); throw e; }
  }
  const plan = archivePlan(type, names, nnn);
  console.log(`${basename(folder)} -> ${prefix}-${nnn}${reusing ? ' (update in place)' : ''}`);
  for (const [src, dest] of plan) {
    console.log(`  ${src}  ->  ${dest}`);
    if (o.dryRun) continue;
    if (src === 'spec.json') await writeFile(join(archive, dest), archivedSpec(await readFile(join(folder, src), 'utf8'), plan, src));
    else await copyFile(join(folder, src), join(archive, dest));
  }
  // Only now: until every file is in, the lock is what keeps this number from being handed out again.
  if (!o.dryRun) await releaseIndex(lock);
  return { type: type.id, prefix, nnn, count: plan.length, reusing };
}

// run the CLI only when invoked directly, so deliver can import archiveOne
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = parseArgs();
  archiveOne(o).then((r) => console.log(o.dryRun ? '(dry-run, nothing written)' : `archived ${r.count} files as ${r.prefix}-${r.nnn}${r.reusing ? ' (updated in place)' : ''}`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
