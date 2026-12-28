#!/usr/bin/env node
/**
 * deliver.mjs — take one reviewed staging folder to the queue: assemble, validate, copy, archive, index.
 *
 *   npm run deliver -- work/<type>-<DATE>-<slug>            fluxogram, slides, article, tutorial: one post
 *   npm run deliver -- work/news-<DATE>[-<theme>]           every candidate that has a meta/<NN>.json
 *   npm run deliver -- <staging-folder> --dry-run           assemble and validate only; writes nothing
 *
 * Run the two review gates (../pietro-enterprise/skills/review) BEFORE this. --dry-run is the objective
 * half of gate 2 on staging. This never posts or books anything.
 *
 * Every post is validated before the first one is written. Safe to run again: it finishes a run that
 * stopped halfway, keeps the post's number, and saves a changed background as bg-*.old-<stamp>.* first.
 * Which staged file becomes which delivered file is the `staging` list in post-types.mjs.
 */
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postType } from './post-types.mjs';
import { archiveOne } from './archive-to-dispatch-posts.mjs';
import { indexFolder } from '../tools/scan-assets.mjs';
import { writeJsonAtomic } from '../tools/atomic-json.mjs';
import { isTaken, loadCalendar } from '../tools/slot-engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENV = resolve(HERE, '..', '..', '..');
const VALIDATOR = resolve(HERE, '..', '..', 'pietro-enterprise', 'registry', 'contracts', 'validate-contract.mjs');

const SENT = 'delivered.json';   // in a news staging folder: candidate number -> the queue folder it went to

const orNull = (e) => { if (e.code === 'ENOENT') return null; throw e; };
const same = (a, b) => a.length === b.length && createHash('sha256').update(a).digest('hex') === createHash('sha256').update(b).digest('hex');
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

/** Writes src over dest only when they differ. A background it would replace is kept beside it (PACS0004). */
export async function putFile(src, dest) {
  const next = await readFile(src);
  const old = await readFile(dest).catch(orNull);
  if (old && same(old, next)) return false;
  if (old && /^bg[-.]/.test(basename(dest))) await copyFile(dest, dest.replace(/(\.\w+)$/, `.old-${stamp()}$1`));
  const tmp = join(dirname(dest), `.tmp-${process.pid}-${basename(dest)}`);
  await writeFile(tmp, next);
  await rename(tmp, dest);
  return true;
}

/** Staging folder -> [{ dir: path under the type's queue folder, files: Map(delivered name -> source) }] */
async function collect(staging) {
  const m = /^([a-z]+)-(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(basename(staging));
  if (!m) throw new Error(`staging folder must be named <type>-<DATE>-<slug>: ${basename(staging)}`);
  const [, id, date, slug] = m;
  const type = postType(id);
  const names = [];
  for (const d of await readdir(staging, { withFileTypes: true })) {
    if (d.isFile()) names.push(d.name);
    else if (d.isDirectory()) for (const n of await readdir(join(staging, d.name))) names.push(`${d.name}/${n}`);
  }
  const posts = new Map();
  for (const name of names.sort()) {
    for (const [re, to] of type.staging) {
      const hit = re.exec(name); if (!hit) continue;
      const key = type.depth === 2 ? hit[1] : '';
      if (!posts.has(key)) posts.set(key, new Map());
      posts.get(key).set(name.replace(re, to), join(staging, name));
      break;
    }
  }
  if (type.depth === 1) {
    if (!slug) throw new Error(`staging needs a slug: ${id}-${date}-<slug>`);
    return { type, posts: posts.size ? [{ dir: `${date}-${slug}`, files: posts.get('') }] : [] };
  }
  const sent = JSON.parse(await readFile(join(staging, SENT), 'utf8').catch(orNull) || '{}');
  const out = [];
  for (const [nn, files] of posts) {
    if (!files.has('meta.json')) throw new Error(`candidate ${nn} has cards or captions but no meta/${nn}.json`);
    const meta = JSON.parse(await readFile(files.get('meta.json'), 'utf8'));
    if (!/^[\w-]+$/.test(meta.slug || '')) throw new Error(`meta/${nn}.json needs a slug`);
    const dir = sent[nn] || join(date, `candidate-${nn}-${meta.slug}`);   // the queue number may differ from the staged one
    if (basename(dir).replace(/^candidate-\d+-/, '') !== meta.slug) throw new Error(`candidate ${nn} was already delivered as ${dir}; a new slug would post it twice. Put the old slug back in meta/${nn}.json`);
    out.push({ nn, dir, files });
  }
  return { type, posts: out, sent };
}

const validate = (dir) => new Promise((res) => {
  execFile(process.execPath, [VALIDATOR, dir], (e, stdout, stderr) => {
    const lines = `${stdout}${stderr}`.split('\n');
    res(e ? (lines.filter((l) => /FAIL/.test(l)).join('\n') || lines.join('\n').trim() || e.message) : '');
  });
});

/** A booking keeps the caption it was made with, and the picture too once it has left this Mac. Says so; changes nothing. */
async function warnBooked(assets, changed, log) {
  const rows = await loadCalendar().catch((e) => { log(`could not check the bookings: ${e.message}`); return []; });
  for (const a of assets) for (const b of rows.filter((r) => r.asset_id === a.asset_id && isTaken(r) && Date.parse(r.slot_iso) > Date.now())) {
    const old = [b.caption.trim() !== a.caption.trim() && 'caption', b.status !== 'waiting' && changed.has(basename(a.media_path)) && 'picture'].filter(Boolean);
    if (old.length) log(`WARNING ${a.asset_id} is booked for ${b.slot_local} with another ${old.join(' and ')}; this delivery does not change the booking. Edit or rebook it in Studio.`);
  }
}

export async function deliver(staging, { dryRun = false, log = console.log } = {}) {
  const src = resolve(staging);
  const { type, posts, sent } = await collect(src);
  if (!posts.length) throw new Error(`nothing to deliver in ${src}: no staged ${type.id} files with the expected names${type.depth === 2 ? ' (cards/post-01-1.png, captions/caption-01-1.txt, backgrounds/bg-01-1.png, meta/01.json)' : ''}`);
  const tmp = await mkdtemp(join(tmpdir(), 'deliver-'));
  try {
    const failed = [];
    for (const p of posts) {
      p.ready = join(tmp, p.dir); p.queue = join(ENV, 'queue', type.queueDir, p.dir);
      await mkdir(p.ready, { recursive: true });
      for (const [name, from] of p.files) if (name !== 'meta.json') await copyFile(from, join(p.ready, name));
      if (p.files.has('meta.json')) {
        // PACS0006 — the number belongs to the delivered folder, never to staging — AGENTS.md (known sites, not exhaustive)
        const { number: _staged, ...meta } = JSON.parse(await readFile(p.files.get('meta.json'), 'utf8'));
        const old = await readFile(join(p.queue, 'meta.json'), 'utf8').catch(orNull);
        const { number, doc_title } = old === null ? {} : JSON.parse(old);   // doc_title is often set by hand on the delivered deck
        await writeJsonAtomic(join(p.ready, 'meta.json'), { ...(doc_title == null ? {} : { doc_title }), ...meta, ...(number == null ? {} : { number }) });
      }
      const lost = (type.needs || []).filter((n) => !p.files.has(n)).map((n) => `  [FAIL] raw background ${n} is not staged`);
      const problems = [await validate(p.ready), ...lost].filter(Boolean).join('\n');
      log(`${problems ? 'FAIL' : 'ok  '} ${type.id} ${p.dir} (${p.files.size} files)${problems ? `\n${problems}` : ''}`);
      if (problems) failed.push(p.dir);
    }
    if (failed.length) throw new Error(`nothing was delivered: ${failed.length} of ${posts.length} failed validation`);
    if (dryRun) { log('dry run: valid, nothing written'); return posts.map((p) => ({ type: type.id, queue: p.queue })); }
    const done = [];
    for (const p of posts) {
      await mkdir(p.queue, { recursive: true });
      if (sent) { sent[p.nn] = p.dir; await writeJsonAtomic(join(src, SENT), sent); }
      // the marker goes last: until it lands, the scanner does not see a half-copied post
      const names = (await readdir(p.ready)).sort((a, b) => type.marker.test(a) - type.marker.test(b));
      const changed = new Set();
      for (const n of names) if (await putFile(join(p.ready, n), join(p.queue, n))) changed.add(n);
      const { nnn, prefix } = await archiveOne({ folder: p.queue, type: type.id, archive: join(ENV, 'dispatch-posts') });
      const assets = await indexFolder(type.id, p.queue);
      done.push({ type: type.id, queue: p.queue, archived: `${prefix}-${nnn}`, assets: assets.map((a) => a.asset_id) });
      log(`delivered ${p.dir} as ${prefix}-${nnn}`);
      await warnBooked(assets, changed, log);
    }
    return done;
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); const o = { dryRun: false }; const paths = [];
  for (const a of args) {
    if (a === '--dry-run') o.dryRun = true;
    else if (a.startsWith('--')) { console.error(`unknown option ${a}`); process.exit(2); }
    else paths.push(a);
  }
  if (paths.length !== 1) { console.error('usage: npm run deliver -- <staging-folder> [--dry-run]'); process.exit(2); }
  deliver(paths[0], o).catch((e) => { console.error(e.message); process.exit(1); });
}
