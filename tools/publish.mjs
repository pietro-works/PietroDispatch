#!/usr/bin/env node
/**
 * publish.mjs — the only writer of db/calendar.json, the one record of every booking. New posts go out
 * through Buffer (buffer.mjs). Rows without a buffer_post_id were booked inside LinkedIn before Buffer and
 * still need its Chrome window to be checked or cancelled.
 *
 *   node publish.mjs plan                                      bookings and the next free slots
 *   node publish.mjs apply --ids <id1,id2> [--dry-run] [--max N]   book into the next free slot of each type
 *   node publish.mjs apply --ids <id> --override               post it right now; an earlier booking stays
 *   node publish.mjs apply-plan --plan <file|-> [--dry-run]    book at given times (- reads stdin)
 *   node publish.mjs edit --plan <file|->                      change the text or time of one booking
 *   node publish.mjs send                                      send waiting posts into Buffer's free places
 *   node publish.mjs sync                                      read back what Buffer did with ours
 *   node publish.mjs unschedule --ids <id1,id2> [--slot <iso>] [--dry-run]
 *   node publish.mjs verify | discover                         LinkedIn's own scheduler, in Chrome
 *
 * Plan rows: { asset_id, slot_iso, caption_override?, source_run? }, or { asset_id, now: true, caption_override? }
 * to post now: a booking in Buffer moves to now, one inside LinkedIn stays. Edit rows: { asset_id, slot_iso, new_slot_iso, new_slot_local, caption }.
 *
 * A row's status:
 *   waiting    has a time, but Buffer's places are full. Nothing was sent.
 *   pending    sent, outcome not known yet. Blocks booking it again; sync settles it.
 *   scheduled  Buffer (or LinkedIn) holds it.   posted  it went out.   failed  it did not, and may be booked again.
 * The last line printed is RESULT {"ok","message"|"error"}, which Studio reads.
 */
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, readlink, rename, rm, symlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic } from './atomic-json.mjs';
import * as buffer from './buffer.mjs';
import { loadSlots, loadCalendar, nextFreeSlot, isTaken, isNative, slotLocal, CALENDAR_PATH } from './slot-engine.mjs';
import { mediaProblem, readMedia } from './media-check.mjs';
import { loadConfig } from '../pipeline/social/config.mjs';
import { assertLiveAllowed } from '../pipeline/social/safety.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const DB_DIR = resolve(TOOLS_DIR, '..', 'db');
const ASSETS_PATH = join(DB_DIR, 'assets.json');
const SHOTS_DIR = join(DB_DIR, 'li-shots');
const MIN = 60e3;
const DRIVE = 60 * buffer.SECOND;   // how long Google Drive may take over one file
const MAX_CHARS = 3000;   // LinkedIn's limit

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const now = () => new Date().toISOString();
const at = (b) => Date.parse(b.slot_iso);
const sameText = (a, b) => String(a).replace(/\s+/g, ' ').trim() === String(b).replace(/\s+/g, ' ').trim();
const noPaths = (text) => String(text).replace(/(:|, \w+)? '?\/\S.*$/s, '.');   // a file's place on this Mac is nobody's business on a page
const note = (b, status, li_result) => Object.assign(b, { status, li_result: noPaths(li_result), updated_at_utc: now() });
/** The post Buffer has for this row, or the failed one the row is about to replace. */
const heldId = (b) => b.buffer_post_id || b.replaces_post_id;
const label = (b) => new Intl.DateTimeFormat('en-GB', { timeZone: b.slot_local.split(' ').at(-1), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at(b));
/** Ends the run with a sentence for the person who asked. */
class Refused extends Error {}

function parseArgs() {
  const [mode = 'help', ...rest] = process.argv.slice(2);
  const o = { mode, ids: null, plan: null, slot: null, dryRun: false, headless: false, max: Infinity, loginTimeout: 600, keepOpen: false, override: false };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--ids') o.ids = rest[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--plan') o.plan = rest[++i];
    else if (a === '--slot') o.slot = rest[++i];
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--headless') o.headless = true;   // LinkedIn Chrome only; a visible window unless asked
    else if (a === '--headful') o.headless = false;   // kept so old commands still parse
    else if (a === '--override') o.override = true;
    else if (a === '--keep-open') o.keepOpen = true;
    else if (a === '--max') o.max = Number(rest[++i]);
    else if (a === '--login-timeout') o.loginTimeout = Number(rest[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  return o;
}

async function readPlan(opts) {
  if (!opts.plan) throw new Error(`${opts.mode} needs --plan <file>, or --plan - to read it from stdin`);
  let text = '';
  if (opts.plan === '-') for await (const c of process.stdin.setEncoding('utf8')) text += c;
  else text = await readFile(resolve(opts.plan), 'utf8');
  const plan = JSON.parse(text);
  if (!Array.isArray(plan) || !plan.length) throw new Error('the plan is empty');
  return plan;
}

/** Nothing leaves while safety.allowLive is off, and a rewritten post (source_run) also needs a person's approval of this text and time. */
async function assertLive(bookings) {
  if ((await loadConfig()).safety.allowLive !== true) throw new Refused('Posting is switched off: safety.allowLive is false in pipeline/social/config.json.');
  await assertLiveAllowed(bookings.filter((b) => b.source_run));
}

/** What its words lack, or ''. */
function wordless(a, caption) {
  if (!String(caption || '').trim()) return 'it has no caption text';
  if (caption.length > MAX_CHARS) return `the caption has ${caption.length} characters, LinkedIn takes ${MAX_CHARS}`;
  if (a.kind === 'document' && !String(a.title || a.slug || '').trim()) return 'it has no document title';
  return '';
}
/** Why this post cannot go out as it is, or ''. Buffer has its own copy of the file of a post it holds. */
const incomplete = async (a, caption) => wordless(a, caption) || (a.buffer_post_id ? '' : mediaProblem(a.media_path, DRIVE));

// PACS0007 — one publisher at a time. Every run that changes the calendar or Buffer holds this lock from its
// first read to its last write, so two runs can neither lose a booking nor send the same post twice. The lock
// is a link that names its process, so it is never there without a name, and it is taken over only when that process is dead — AGENTS.md (known sites, not exhaustive)
const LOCK = `${CALENDAR_PATH}.lock`;
function alive(pid) {
  try { return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).includes('publish.mjs'); }   // a reused PID is another program
  catch (e) { return e.status !== 1; }   // 1: no such process. Anything else: cannot tell, so assume it lives
}
async function withCalendarLock(fn) {
  await mkdir(DB_DIR, { recursive: true });
  const until = Date.now() + 15e3;
  for (;;) {
    try { await symlink(String(process.pid), LOCK); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const pid = Number(await readlink(LOCK).catch(() => ''));
    if (pid && !alive(pid)) {
      const dead = `${LOCK}.dead-${process.pid}`;
      if (!await rename(LOCK, dead).then(() => true, () => false)) continue;
      const mine = Number(await readlink(dead)) === pid;
      if (mine) { await rm(dead); continue; }
      await rename(dead, LOCK);   // someone else took over first
    }
    if (Date.now() > until) { console.log(`held by ${pid || 'an unknown run'}: ${LOCK}`); throw new Refused('Another run is still working. Try again in a minute.'); }
    await new Promise((r) => setTimeout(r, 300));
  }
  try { return await fn(await loadCalendar()); }
  finally { await rm(LOCK, { force: true }); }
}
const save = (rows) => writeJsonAtomic(CALENDAR_PATH, rows);

/** Buffer cannot take a post for a time that is gone. */
const expire = (rows) => rows.filter((b) => b.status === 'waiting' && at(b) < Date.now() + 2 * MIN).map((b) => note(b, 'failed', 'Its time passed before Buffer had a free place.'));

/** Copies what Buffer holds into our row. Buffer owns the text and the time once it has the post. */
function adopt(b, post) {
  Object.assign(b, { buffer_post_id: post.id, link: post.externalLink || '' });
  const when = post.sentAt || post.dueAt; const zone = b.slot_local.split(' ').at(-1);
  if (post.text && !sameText(post.text, b.caption)) b.caption = post.text;
  if (when && Date.parse(when) !== at(b) && (post.sentAt || !b.post_now)) Object.assign(b, { slot_iso: when.replace(/\.\d{3}Z$/, 'Z'), slot_local: slotLocal(when, zone) });
  if (post.status === 'sent') return note(b, 'posted', 'Went out through Buffer.');
  if (post.status === 'scheduled') return post.assets.length ? note(b, 'scheduled', 'Booked in Buffer.') : note(b, 'failed', 'Buffer holds it without its picture and will send it like that. Book it again to replace it.');
  if (post.status === 'sending') return note(b, 'pending', 'Buffer is sending it.');
  return note(b, 'failed', post.status === 'error' ? `LinkedIn refused it: ${post.error?.message || 'no reason given'}` : 'Buffer holds it as a draft, so it will not go out.');
}

/** "Now" is not done when Buffer says yes: read the post back until it is out or refused. */
async function follow(b, rows) {
  for (const wait of [3, 5, 8, 12]) {
    if (b.status === 'posted' || b.status === 'failed') return;
    await buffer.sleep(wait);
    const post = await buffer.get(b.buffer_post_id).catch(() => null);
    if (post) { adopt(b, post); if (b.status === 'scheduled') note(b, 'pending', 'Buffer is sending it.'); await save(rows); }
  }
}

/**
 * Sends one row that is already in `rows` and saves after every step that matters. The row ends scheduled, posted,
 * waiting, failed, or pending when Buffer never answered. Returns false when the batch must stop calling Buffer.
 * A fault that passes (the key, the connection, Google Drive) leaves the row waiting: only what this post itself lacks fails it.
 */
async function sendToBuffer(b, rows) {
  const full = 'Buffer is full. It waits for a free place.';
  if (!b.post_now && rows.filter((r) => r.buffer_post_id && r.status === 'scheduled' && at(r) > Date.now()).length >= buffer.LIMIT) { note(b, 'waiting', full); await save(rows); return true; }
  const mark = async (step) => { note(b, 'pending', step); b.attempted_at = now(); await save(rows); };
  try {
    const why = wordless({ slug: b.asset_id, ...b }, b.caption);
    if (why) throw new buffer.BufferError('refused', `Not sent: ${why}.`);
    const file = await readMedia(b.media_path, DRIVE).catch((e) => { throw new buffer.BufferError(e.kind || 'later', `Not sent: ${e.message}.`); });   // it may have waited for weeks since it was checked
    // A failed try can still sit in Buffer, where it could be sent again by hand. It leaves before its replacement comes.
    if (b.replaces_post_id) {
      const old = await buffer.get(b.replaces_post_id);
      if (old && (['sent', 'sending'].includes(old.status) || (old.status === 'scheduled' && old.assets.length))) { delete b.replaces_post_id; adopt(b, old); await save(rows); return true; }
      if (old) await buffer.remove(old.id);
      delete b.replaces_post_id;
    }
    await mark('Uploading.');
    const mediaId = await buffer.upload(basename(b.media_path), file);
    await mark('Sent to Buffer, no answer yet.');
    const { post, full: noPlace, message } = await buffer.create({ mediaId, kind: b.kind, title: b.title, text: b.caption, dueAt: b.post_now ? 'now' : b.slot_iso });
    if (noPlace) { note(b, b.post_now ? 'failed' : 'waiting', b.post_now ? `Buffer has no free place: ${message}` : full); await save(rows); return true; }
    b.buffer_post_id = post.id; b.attempts += 1; await save(rows);   // the ID first: from here on the post can always be found
    if (!post.assets.length && post.status === 'scheduled') { await buffer.remove(post.id); throw new buffer.BufferError('refused', 'Buffer took the text without the picture, so it was taken back.'); }
    adopt(b, post);
    if (b.post_now) { if (b.status === 'scheduled') note(b, 'pending', 'Buffer is sending it.'); await save(rows); await follow(b, rows); }
  } catch (e) {
    const sent = b.li_result === 'Sent to Buffer, no answer yet.';
    if (b.buffer_post_id ? e.kind !== 'refused' : sent && !['refused', 'wait'].includes(e.kind)) note(b, 'pending', 'Buffer did not answer, so it may or may not be booked.');
    else if (e.kind !== 'refused' && !b.post_now) note(b, 'waiting', e.message);   // it never left, so its time is kept
    else note(b, 'failed', e.message);
    await save(rows);
    return !['wait', 'unknown'].includes(e.kind);
  }
  await save(rows);
  return true;
}

/** Sends rows in order. Once Buffer is full or wants quiet, the rest wait instead of failing. */
async function sendAll(bookings, rows) {
  let go = true;
  for (const b of bookings) {
    if (go) go = await sendToBuffer(b, rows);
    else { note(b, b.post_now ? 'failed' : 'waiting', 'Not sent yet. Send it again later.'); await save(rows); }
    console.log(`${b.asset_id}: ${b.status}, ${b.li_result}`);
  }
}

/** One sentence for what became of these bookings. Throws it when any of them did not make it. */
function outcome(bookings) {
  if (bookings.length > 1) {
    const n = (s) => bookings.filter((b) => b.status === s).length;
    const text = [['scheduled', 'booked'], ['posted', 'posted'], ['waiting', 'waiting for a free place'], ['pending', 'without a clear answer'], ['failed', 'failed']].filter(([s]) => n(s)).map(([s, w]) => `${n(s)} ${w}`).join(', ');
    if (n('failed') || n('pending')) throw new Refused(`${text}.`);
    return `${text[0].toUpperCase()}${text.slice(1)}.`;
  }
  const [b] = bookings;
  if (b.status === 'scheduled') return `Goes out ${label(b)}.`;
  if (b.status === 'posted') return 'Posted on LinkedIn.';
  if (b.status === 'waiting') return b.li_result.startsWith('Buffer is full') ? `Saved. It waits for a free place, for ${label(b)}.` : `Saved, not sent yet. ${b.li_result}`;
  if (b.status === 'pending' && b.li_result === 'Buffer is sending it.') return 'Buffer is sending it now.';
  if (b.status === 'pending') throw new Refused('Buffer did not answer, so the post may be booked. Sync in a few minutes before trying again.');
  throw new Refused(b.li_result);
}

/**
 * The one way a new booking starts. `wanted` rows: { asset_id, slot?, caption?, source_run?, now?, override? }.
 * Checks every rule, then returns { bookings, skipped } without writing anything.
 */
async function check(wanted, calendar) {
  const assets = new Map(JSON.parse(await readFile(ASSETS_PATH, 'utf8')).map((a) => [a.asset_id, a]));
  const tz = (await loadSlots()).timezone;
  const bookings = []; const skipped = [];
  for (const w of wanted) {
    const a = assets.get(w.asset_id); const caption = w.caption || a?.caption || '';
    const taken = [...calendar.filter(isTaken), ...bookings];
    const mine = taken.filter((b) => b.asset_id === w.asset_id);
    const native = (b) => isNative(b) && at(b) > Date.now();   // still ahead, inside LinkedIn
    const refuse = async () => {
      if (!a) return 'it is not in the index, sync first';
      if (a.manual_only) return 'an article cover is uploaded by hand, never scheduled';
      if (!w.override && mine.some((b) => !(w.now && native(b)))) { const b = mine.find((x) => !native(x)) || mine[0]; return b.status === 'pending' ? 'an earlier try has no clear answer yet, sync first' : at(b) > Date.now() ? `it is already booked for ${label(b)}` : `it already went out ${label(b)}`; }
      if (!w.now) {
        if (Number.isNaN(Date.parse(w.slot?.slot_iso))) return 'it has no valid time';
        if (at(w.slot) < Date.now() + 30 * MIN) return 'the time must be at least 30 minutes away';
        if (taken.some((b) => at(b) === at(w.slot))) return 'another post already has that time';
      }
      const twin = !w.override && taken.find((b) => b.asset_id !== w.asset_id && sameText(b.caption, caption));
      if (twin) return `another post already uses this caption (${label(twin)})`;
      return incomplete(a, caption);
    };
    const why = await refuse();
    if (why) { skipped.push({ asset_id: w.asset_id, why }); continue; }
    const t = now(); const slot = w.now ? { slot_iso: t, slot_local: slotLocal(t, tz) } : { slot_iso: w.slot.slot_iso, slot_local: slotLocal(w.slot.slot_iso, tz) };
    const old = calendar.findLast((b) => b.asset_id === a.asset_id && b.status === 'failed' && heldId(b));
    bookings.push({
      asset_id: a.asset_id, type: a.type, kind: a.kind, title: a.title || a.slug, media_path: a.media_path, caption,
      ...(w.source_run ? { source_run: w.source_run } : {}), ...slot, ...(w.now ? { post_now: true } : {}), ...(old ? { replaces_post_id: heldId(old) } : {}),
      status: 'pending', attempts: 0, li_result: '', updated_at_utc: now(),
    });
  }
  return { bookings, skipped };
}

/** Checks, shows and books `wanted`. A new booking replaces the failed tries of its post, never a live row. */
async function book(wanted, calendar, skippedBefore, opts) {
  const { bookings, skipped } = await check(wanted, calendar);
  const all = [...skippedBefore, ...skipped];
  for (const s of all) console.log(`skip ${s.asset_id} (${s.why})`);
  console.log(`to schedule: ${bookings.length}`);
  for (const b of bookings) console.log(`  ${b.slot_local}  ${b.type}/${b.kind}  ${b.asset_id}`);
  if (all.length) process.exitCode = 1;   // asked for something that will not happen
  if (!bookings.length) throw new Refused(all.length === 1 ? `Not booked: ${all[0].why}.` : `Nothing was booked: ${plural(all.length, 'post')} refused.`);
  if (opts.dryRun) { console.log('dry-run: nothing written, nothing sent'); return ''; }
  await assertLive(bookings);
  const rows = [...calendar.filter((r) => isTaken(r) || !bookings.some((b) => b.asset_id === r.asset_id)), ...bookings];
  await save(rows);
  await sendAll(bookings, rows);
  return outcome(bookings) + (all.length ? ` ${plural(all.length, 'post')} refused.` : '');
}

const locked = (opts, fn) => (opts.dryRun ? loadCalendar().then(fn) : withCalendarLock(async (rows) => { if (expire(rows).length) await save(rows); return fn(rows); }));

async function modeApply(opts) {
  if (!opts.ids?.length) throw new Error('apply needs --ids <id1,id2,...>');
  if (opts.override && opts.ids.length !== 1) throw new Error('--override posts one asset at a time');
  return locked(opts, async (rows) => {
    if (opts.override) return book([{ asset_id: opts.ids[0], now: true, override: true }], rows, [], opts);
    const slots = await loadSlots(); const types = new Map(JSON.parse(await readFile(ASSETS_PATH, 'utf8')).map((a) => [a.asset_id, a.type]));
    const reserved = []; const wanted = []; const skipped = [];
    for (const asset_id of opts.ids) {
      if (wanted.length >= opts.max) { skipped.push({ asset_id, why: 'over --max' }); continue; }
      if (!types.has(asset_id) || rows.some((b) => b.asset_id === asset_id && isTaken(b))) { wanted.push({ asset_id }); continue; }   // check() says why, and it keeps no slot
      let slot; try { slot = nextFreeSlot(types.get(asset_id), rows, slots, reserved); } catch (e) { skipped.push({ asset_id, why: e.message }); continue; }
      if (!slot) { skipped.push({ asset_id, why: 'no free slot in the window' }); continue; }
      reserved.push(slot.slot_iso); wanted.push({ asset_id, slot });
    }
    return book(wanted, rows, skipped, opts);
  });
}

async function modeApplyPlan(opts) {
  const plan = await readPlan(opts);
  return locked(opts, async (rows) => {
    const held = plan.length === 1 && plan[0].now && rows.find((b) => b.asset_id === plan[0].asset_id && (b.status === 'waiting' || (b.status === 'scheduled' && b.buffer_post_id)));
    if (held && !opts.dryRun) return moveToNow(held, plan[0].caption_override || held.caption, rows);
    return book(plan.map((p) => ({ asset_id: p.asset_id, now: p.now === true, slot: p, caption: p.caption_override, source_run: p.source_run })), rows, [], opts);
  });
}

/** What stops this caption from replacing the one of booking b, or ''. */
const badCaption = (b, caption, rows) => {
  const twin = rows.find((r) => r !== b && isTaken(r) && r.asset_id !== b.asset_id && sameText(r.caption, caption));
  return twin ? `another post already uses this caption (${label(twin)})` : incomplete({ slug: b.asset_id, ...b }, caption);
};

/** Post now for a post Buffer already has, or that waits for it: the same booking goes out, once. */
async function moveToNow(b, caption, rows) {
  const why = await badCaption(b, caption, rows);
  if (why) throw new Refused(`Not posted: ${why}.`);
  const before = { ...b }; const t = now();
  const moved = { caption, slot_iso: t, slot_local: slotLocal(t, b.slot_local.split(' ').at(-1)), post_now: true };
  await assertLive([{ ...b, ...moved }]);
  const putBack = async (reason) => { for (const k of Object.keys(b)) delete b[k]; Object.assign(b, before); await save(rows); throw new Refused(`Not posted, still ${before.status === 'waiting' ? 'waiting' : 'booked'} for ${label(b)}. ${reason}`); };
  if (b.status === 'waiting') {
    Object.assign(b, moved);
    await sendToBuffer(b, rows);
    if (b.status === 'failed' && !b.buffer_post_id) await putBack(b.li_result);
    return outcome([b]);
  }
  try {
    if (caption !== b.caption) { const post = await buffer.edit(b.buffer_post_id, { text: caption }); b.caption = caption; adopt(b, post); before.caption = b.caption; await save(rows); }
    const post = await buffer.sendNow(b.buffer_post_id);
    Object.assign(b, moved); adopt(b, post);
  } catch (e) {
    const post = await buffer.get(b.buffer_post_id).catch(() => undefined);
    if (post && !['scheduled', 'sending', 'sent'].includes(post.status)) { adopt(b, post); await save(rows); throw new Refused(b.li_result); }
    if (post?.status === 'scheduled') await putBack(e.message);
    if (post) { Object.assign(b, moved); adopt(b, post); } else { Object.assign(b, { post_now: true }); note(b, 'pending', 'Buffer did not answer, so it may have gone out.'); await save(rows); throw new Refused('Buffer did not answer, so the post may be out. Sync before trying again.'); }
  }
  if (b.status === 'scheduled') note(b, 'pending', 'Buffer is sending it.');
  await save(rows);
  await follow(b, rows);
  return outcome([b]);
}

async function modeEdit(opts) {
  const [p] = await readPlan(opts);
  return withCalendarLock(async (rows) => {
    const b = rows.find((r) => r.asset_id === p.asset_id && isTaken(r) && at(r) === Date.parse(p.slot_iso));
    if (!b) throw new Refused('That booking is no longer there. Sync to see what changed.');
    if (isNative(b)) throw new Refused('LinkedIn holds this one, so change it there.');
    if (!['waiting', 'scheduled'].includes(b.status)) throw new Refused(b.status === 'posted' ? 'It already went out.' : 'Its last step has no clear answer yet. Sync first.');
    if (at(b) < Date.now()) throw new Refused('Its time has passed. Sync first.');
    const caption = p.caption ?? b.caption; const iso = p.new_slot_iso || b.slot_iso; const moved = Date.parse(iso) !== at(b);
    if (moved && !(Date.parse(iso) > Date.now() + 30 * MIN)) throw new Refused('Not changed: the time must be at least 30 minutes away.');
    if (moved && rows.some((r) => r !== b && isTaken(r) && at(r) === Date.parse(iso))) throw new Refused('Not changed: another post already has that time.');
    const why = await badCaption(b, caption, rows);
    if (why) throw new Refused(`Not changed: ${why}.`);
    const next = { caption, slot_iso: iso, slot_local: slotLocal(iso, b.slot_local.split(' ').at(-1)) };
    await assertLive([{ ...b, ...next }]);
    if (b.buffer_post_id) {
      let post;
      try { post = await buffer.edit(b.buffer_post_id, { ...(caption === b.caption ? {} : { text: caption }), ...(moved ? { dueAt: iso } : {}) }); }
      catch (e) {
        post = await buffer.get(b.buffer_post_id).catch(() => undefined);
        if (post) { adopt(b, post); await save(rows); }
        if (!post || !sameText(post.text, caption) || Date.parse(post.dueAt) !== Date.parse(iso)) throw new Refused(e.kind === 'unknown' && !post ? 'Buffer did not answer, so the change may be missing. Sync to see.' : `Not changed. ${e.message}`);
      }
      Object.assign(b, next); adopt(b, post);
    } else { Object.assign(b, next); await sendToBuffer(b, rows); }   // its new time may be before the next refill
    await save(rows);
    return outcome([b]);
  });
}

async function modeSend() {
  return withCalendarLock(async (rows) => {
    const late = expire(rows).length; if (late) await save(rows);
    const waiting = rows.filter((b) => b.status === 'waiting').sort((a, b) => at(a) - at(b));
    if (!waiting.length) return late ? `Nothing sent: the time of ${plural(late, 'waiting post')} passed.` : 'Nothing is waiting.';
    const free = buffer.LIMIT - rows.filter((r) => r.buffer_post_id && r.status === 'scheduled' && at(r) > Date.now()).length;
    if (free < 1) throw new Refused('Buffer is still full.');
    await assertLive([]);
    const ready = []; const held = [];
    for (const b of waiting) await assertLive([b]).then(() => ready.push(b), (e) => held.push(note(b, 'waiting', `Held back: ${e.message}`)));   // one rewrite without its approval must not stop the others
    if (held.length) await save(rows);
    if (!ready.length) throw new Refused(held[0].li_result);
    // a post that cannot go leaves its place to the next one; after three of them the trouble is not the post
    const batch = []; let places = free; let misses = 0;
    while (places > 0 && misses < 3 && batch.length < ready.length) {
      const b = ready[batch.length]; batch.push(b);
      const go = await sendToBuffer(b, rows); console.log(`${b.asset_id}: ${b.status}, ${b.li_result}`);
      if (!go) break;
      if (['waiting', 'failed'].includes(b.status)) misses += 1; else places -= 1;
    }
    if (batch.every((b) => b.status === 'waiting')) throw new Refused(batch[0].li_result);
    return outcome(batch) + (held.length ? ` ${plural(held.length, 'post')} held back until approved.` : '');
  });
}

/** Settles every row Buffer has a say in. Reads Buffer, changes only the calendar, sends nothing. */
async function modeSync() {
  return withCalendarLock(async (rows) => {
    const changes = expire(rows).length; if (changes) await save(rows);
    const open = rows.filter((b) => b.status === 'pending' || (b.status === 'scheduled' && b.buffer_post_id));
    let changed = changes; const gone = new Set();
    // A failed post can be retried by hand in Buffer. After a week nobody does.
    for (const b of rows.filter((r) => r.status === 'failed' && heldId(r) && Date.now() - Date.parse(r.updated_at_utc) < 7 * 24 * 60 * MIN)) {
      const post = await buffer.get(heldId(b));
      if (['sent', 'sending', 'scheduled'].includes(post?.status) && adopt(b, post).status !== 'failed') { changed += 1; await save(rows); console.log(`${b.asset_id}: ${b.status}, ${b.li_result}`); }
    }
    if (open.length) {
      const since = new Date(Math.min(...open.map((b) => Date.parse(b.attempted_at || b.updated_at_utc))) - 24 * 60 * MIN).toISOString();   // a wrong clock must not hide a post
      const posts = await buffer.list({ since }); const byId = new Map(posts.map((p) => [p.id, p]));
      const known = new Set(rows.map((b) => b.buffer_post_id).filter(Boolean));
      for (const b of open) {
        const was = JSON.stringify([b.status, b.slot_iso, b.caption]); const settled = Date.now() - Date.parse(b.attempted_at || b.updated_at_utc) > 5 * MIN;
        // No ID: the answer to our create was lost. A post nobody claims, made since then, is ours if it says the same.
        // With other words it may be ours or a hand-made one: only a person can tell, so the row stays locked.
        const sinceTry = (p) => Date.parse(p.createdAt) - Date.parse(b.attempted_at || b.updated_at_utc);
        const stray = b.buffer_post_id ? [] : posts.filter((p) => !known.has(p.id) && sinceTry(p) > -2 * MIN);
        const mine = b.buffer_post_id ? byId.get(b.buffer_post_id) || await buffer.get(b.buffer_post_id) : stray.find((p) => sameText(p.text, b.caption));
        if (mine) { known.add(mine.id); adopt(b, mine); }
        else if (!settled) continue;   // too soon to say it is not there
        else if (stray.some((p) => sinceTry(p) < 5 * MIN)) { b.li_result = 'Buffer holds a post from the same minutes with other words. Check it in Buffer.'; continue; }
        else if (!b.buffer_post_id) {
          // Its time is kept when nothing can have reached Buffer: the run died before asking, or no unclaimed post there has its words or its time.
          const mayBeThere = b.li_result !== 'Uploading.' && posts.some((p) => !known.has(p.id) && (sameText(p.text, b.caption) || Date.parse(p.dueAt) === at(b)));
          note(b, b.post_now || mayBeThere || at(b) < Date.now() + 2 * MIN ? 'failed' : 'waiting', 'Buffer never got it.');
        }
        else if (at(b) < Date.now()) note(b, 'posted', 'No longer in Buffer, and its time has passed.');   // never offer it again on a guess
        else gone.add(b);
        if (gone.has(b) || was !== JSON.stringify([b.status, b.slot_iso, b.caption])) { changed += 1; console.log(`${b.asset_id}: ${gone.has(b) ? 'deleted in Buffer, booking removed' : `${b.status}, ${b.li_result}`}`); }
      }
      await save(rows.filter((b) => !gone.has(b)));
    }
    await writeJsonAtomic(join(DB_DIR, 'synced.json'), { synced_at: now() });
    return changed ? `Synced, ${plural(changed, 'change')}.` : 'Synced, nothing changed.';
  });
}

async function modePlan() {
  const slots = await loadSlots(); const calendar = await loadCalendar();
  console.log(`calendar=${CALENDAR_PATH}\nbookings=${calendar.length} ${JSON.stringify(calendar.reduce((m, b) => ((m[b.status] = (m[b.status] || 0) + 1), m), {}))}`);
  for (const type of new Set((slots.pools || []).filter((p) => p.managed).flatMap((p) => p.types || []))) console.log(`next ${type}: ${nextFreeSlot(type, calendar, slots)?.slot_local || '(full)'}`);
  for (const b of calendar.filter((x) => isTaken(x) && at(x) > Date.now()).sort((a, c) => at(a) - at(c))) console.log(`  ${b.slot_local}  ${b.status.padEnd(9)} ${isNative(b) ? 'linkedin' : 'buffer  '} ${b.asset_id}`);
}

/** LinkedIn's Chrome is loaded only for bookings that live inside LinkedIn. */
const linkedin = () => import('./linkedin-core.mjs');

async function ensureLogin(li, page, opts) {
  if (await li.isLoggedIn(page)) return;
  if (opts.headless) throw new Error('Not logged in and running headless. Run "discover" once to authenticate the profile.');
  console.log(`Log in to LinkedIn in the opened Chrome window. Waiting up to ${opts.loginTimeout}s...`);
  if (!await li.waitForLogin(page, opts.loginTimeout)) throw new Error('LinkedIn login was not detected before timeout');
}

/**
 * Takes bookings off the schedule and frees their time. A waiting row is dropped, one in Buffer is deleted there,
 * one inside LinkedIn is deleted in Chrome (deleteScheduledPost acts only when exactly one post matches the slot).
 */
async function modeUnschedule(opts) {
  if (!opts.ids?.length) throw new Error('unschedule needs --ids <id1,id2,...>');
  return locked(opts, async (rows) => {
    const targets = rows.filter((b) => opts.ids.includes(b.asset_id) && (!opts.slot || at(b) === Date.parse(opts.slot)) && (b.status === 'waiting' || (['scheduled', 'verified'].includes(b.status) && (b.buffer_post_id || at(b) > Date.now()))));
    console.log(`to unschedule: ${targets.length}`);
    for (const b of targets) console.log(`  ${b.slot_local}  ${isNative(b) ? 'linkedin' : 'buffer'}  ${b.asset_id}`);
    if (!targets.length) throw new Refused('Nothing to cancel: it is not booked, or it already went out.');
    if (opts.dryRun) { console.log('dry-run: nothing changed'); return ''; }
    const removed = new Set(); const problems = [];
    const drop = async (b) => { removed.add(b); await save(rows.filter((r) => !removed.has(r))); };
    for (const b of targets.filter((x) => !isNative(x))) {
      try {
        if (b.buffer_post_id) {
          const post = await buffer.get(b.buffer_post_id);
          if (post && ['sent', 'sending'].includes(post.status)) { adopt(b, post); await save(rows.filter((r) => !removed.has(r))); throw new Refused('Too late: it already went out.'); }
          if (post) await buffer.remove(post.id);
        }
        await drop(b);
      } catch (e) { problems.push(e.kind === 'unknown' ? 'Buffer did not answer, so it may still go out. Sync, then try again.' : e.message); console.log(`failed ${b.asset_id}: ${e.message}`); }
    }
    const native = targets.filter(isNative);
    if (native.length) {
      const li = await linkedin();
      await li.runWithChrome(opts, async ({ page, sessionId, client }) => {
        await ensureLogin(li, page, opts);
        for (const b of native) {
          try {
            await li.clearTransientUi(page);
            await li.navigate(page, client, sessionId, 'https://www.linkedin.com/feed/');
            await li.sleep(1500);
            console.log(`${b.asset_id}: ${await li.deleteScheduledPost(page, b.slot_local, { client, sessionId })}`);
            await drop(b);
          } catch (error) {
            problems.push(String(error.message || error).slice(0, 240));
            const shot = await li.screenshot(page, SHOTS_DIR, `unschedule-fail-${b.asset_id.replace(/[^a-z0-9]+/gi, '_')}`).catch(() => '');
            console.log(`failed ${b.asset_id}: ${problems.at(-1)} shot=${shot}`);
          }
          await li.sleep(2000);
        }
      });
    }
    if (problems.length) throw new Refused(problems.length === 1 ? problems[0] : `${plural(removed.size, 'booking')} cancelled, ${problems.length} not. ${problems[0]}`);
    return `${removed.size === 1 ? 'Booking' : `${removed.size} bookings`} cancelled.`;
  });
}

async function modeDiscover(opts) {
  const li = await linkedin();
  await li.runWithChrome(opts, async ({ page }) => {
    await ensureLogin(li, page, opts);
    const shot = await li.screenshot(page, SHOTS_DIR, 'discover').catch(() => '');
    console.log(`logged_in=true screenshot=${shot}`);
  });
}

/**
 * verify: read LinkedIn's own Scheduled tab and diff it against the calendar. The calendar records
 * intent and the publisher's own claim; LinkedIn's list is the only proof a post is actually booked.
 * Buffer's posts are not there; sync covers those. Checks, for every future native booking: a row exists at that date and time and its caption starts
 * the same; flags duplicate slots; lists rows LinkedIn has that the calendar does not (informational,
 * e.g. posts scheduled by hand). Exits 1 on any missing row, caption mismatch or duplicate.
 */
async function modeVerify(opts) {
  const calendar = await loadCalendar();
  const expected = calendar.filter((b) => isNative(b) && at(b) > Date.now() + MIN);
  console.log(`calendar: ${expected.length} future bookings inside LinkedIn`);
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  let bad = false;
  const li = await linkedin();
  await li.runWithChrome(opts, async ({ page }) => {
    await ensureLogin(li, page, opts);
    const list = await li.readScheduledList(page);
    const byWhen = new Map(list.entries.map((e) => [e.when, e]));
    const missing = []; const capBad = [];
    for (const b of expected) {
      const when = li.scheduledRowLabel(b.slot_local); const got = byWhen.get(when);
      if (!got) missing.push(`${b.asset_id} @ ${when}`);
      else if (!norm(got.cap).startsWith(norm(b.caption).slice(0, 25))) capBad.push(`${b.asset_id} @ ${when}: LinkedIn "${norm(got.cap).slice(0, 40)}" vs calendar "${norm(b.caption).slice(0, 40)}"`);
    }
    const expWhen = new Set(expected.map((b) => li.scheduledRowLabel(b.slot_local)));
    const extra = list.entries.filter((e) => !expWhen.has(e.when)).map((e) => `${e.when} "${norm(e.cap).slice(0, 40)}"`);
    const dup = list.entries.length - byWhen.size;
    console.log(`LinkedIn: Scheduled (${list.count}), ${list.entries.length} rows read`);
    for (const m of missing) console.log(`  MISSING on LinkedIn: ${m}`);
    for (const m of capBad) console.log(`  CAPTION MISMATCH: ${m}`);
    for (const m of extra) console.log(`  on LinkedIn, not in calendar: ${m}`);
    if (dup) console.log(`  DUPLICATE slots on LinkedIn: ${dup}`);
    if (list.count !== null && list.count !== list.entries.length) console.log(`  WARNING: label says ${list.count} but ${list.entries.length} rows were read`);
    bad = missing.length > 0 || capBad.length > 0 || dup > 0;
    await li.screenshot(page, SHOTS_DIR, 'verify').catch(() => '');
  });
  console.log(bad ? 'verify: MISMATCH' : 'verify: OK');
  if (bad) process.exitCode = 1;
}

const MODES = { plan: modePlan, apply: modeApply, 'apply-plan': modeApplyPlan, edit: modeEdit, send: modeSend, sync: modeSync, unschedule: modeUnschedule, verify: modeVerify, discover: modeDiscover };

async function main() {
  const opts = parseArgs();
  if (['help', '--help', '-h'].includes(opts.mode)) { console.log(`publish.mjs ${Object.keys(MODES).join(' | ')}   (options are at the top of this file)`); return; }
  if (!MODES[opts.mode]) throw new Error(`Unknown mode: ${opts.mode}`);
  if (opts.dryRun && ['send', 'edit', 'sync'].includes(opts.mode)) throw new Error(`${opts.mode} has no dry run`);
  const message = await MODES[opts.mode](opts);
  if (message) console.log(`${message}\nRESULT ${JSON.stringify({ ok: true, message })}`);
}

main().catch((e) => {
  const expected = e instanceof Refused || e instanceof buffer.BufferError;
  console.error(expected ? e.message : e.stack || e.message);
  console.log(`RESULT ${JSON.stringify({ ok: false, error: noPaths(e.message) })}`);
  process.exitCode = 1;
}).finally(() => process.stdout.write('', () => process.exit()));   // nothing left open may keep the run alive
