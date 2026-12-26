#!/usr/bin/env node
/**
 * M06. Claude draft -> OpenAI rewrite -> publisher.
 *
 *   node pipeline/social/run.mjs draft   --asset <asset_id> [--claude-model <id>]
 *   node pipeline/social/run.mjs publish --run <run_id> --slot "YYYY-MM-DD HH:MM" [--live]
 *   node pipeline/social/run.mjs run     --asset <asset_id> --slot "YYYY-MM-DD HH:MM"
 *   node pipeline/social/run.mjs approve --run <run_id> --slot "YYYY-MM-DD HH:MM"
 *
 * The Claude stage is unchanged: its output is the caption already in db/assets.json.
 * Nothing posts by itself: run ends at human review, and --live also needs an approval and
 * safety.allowLive (safety.mjs). Without --live, publish stops at publish.mjs --dry-run: no browser, no calendar write.
 * Posting uses the same visible Chrome and signed-in profile as every other post.
 */
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, ROOT } from './config.mjs';
import { RunRecord } from './records.mjs';
import { rewrite } from './rewrite.mjs';
import { askApproval } from './safety.mjs';
import { writeJsonAtomic } from '../../tools/atomic-json.mjs';
import { loadCalendar, loadSlots, partsInZone, zonedLocalToUtcIso } from '../../tools/slot-engine.mjs';

const SECRET = /key|token|secret|passw|credential/i;
const publisherEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET.test(k)));

async function draft(o, cfg) {
  const asset = JSON.parse(await readFile(join(ROOT, 'db', 'assets.json'), 'utf8')).find((a) => a.asset_id === o.asset);
  if (!asset) throw new Error(`not in db/assets.json: ${o.asset}`);
  if (!asset.caption?.trim()) throw new Error(`no caption to rewrite: ${o.asset}`);
  const rec = await RunRecord.create(asset.asset_id);
  console.log(`run ${rec.data.run_id}`);
  await rec.step('claude_draft', async () => {
    rec.data.models.claude = o['claude-model'] || null;   // the draft carries no model id; null means not stated
    await rec.putText('01-claude', asset.caption);
  });
  await rec.step('openai_rewrite', async (s) => {
    try {
      const r = await rewrite(asset.caption, cfg.rewrite, { log: console.log });
      Object.assign(s, { attempts: r.attempts, spec: cfg.rewrite.specPath, spec_sha256: r.spec_sha256 });
      rec.data.models.openai = r.attempts.at(-1).model;
      await rec.putText('02-openai', r.text);
    } catch (e) { if (e.attempts) s.attempts = e.attempts; throw e; }
  });
  await rec.finish('drafted');
  console.log(`original ${rec.textPath('01-claude')}\nrewrite  ${rec.textPath('02-openai')}`);
  return rec;
}

function runPublisher(args) {
  return new Promise((res, rej) => {
    const p = spawn(process.execPath, [join(ROOT, 'tools', 'publish.mjs'), ...args], { cwd: ROOT, env: publisherEnv(), stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    p.on('error', rej); p.on('close', (code) => (code ? rej(new Error(`publish.mjs exited ${code}`)) : res(out)));
  });
}

async function slotFrom(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(text || '');
  if (!m) throw new Error('--slot must be "YYYY-MM-DD HH:MM"');
  const tz = (await loadSlots()).timezone || 'Europe/Warsaw';
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  const slot_iso = zonedLocalToUtcIso({ year, month, day, hour, minute }, tz);
  const back = partsInZone(new Date(slot_iso), tz);   // Feb 31 or a skipped DST hour would land on another time
  if (back.month !== month || back.day !== day || back.hour !== hour || back.minute !== minute) throw new Error(`--slot is not a real time in ${tz}: ${text}`);
  return { slot_iso, slot_local: `${text} ${tz}` };
}

async function publish(rec, o) {
  const slot = await slotFrom(o.slot);
  const text = await rec.getText('02-openai');
  const id = rec.data.run_id;
  await rec.step(o.live ? 'publish_live' : 'publish_dry_run', async (s) => {
    Object.assign(s, slot);
    const plans = join(ROOT, 'db', 'social', 'plans'); await mkdir(plans, { recursive: true });
    const plan = join(plans, `${id}.json`);
    await writeJsonAtomic(plan, [{ asset_id: rec.data.asset_id, ...slot, caption_override: text, source_run: id }]);
    const out = await runPublisher(['apply-plan', '--plan', plan, ...(o.live ? [] : ['--dry-run'])]);
    if (!/^to schedule: 1$/m.test(out)) throw new Error('the publisher refused this booking; see its skip line above');
    if (!o.live) return;
    // publish.mjs exits 0 when a single booking fails, so the calendar row is the evidence
    const row = (await loadCalendar()).find((b) => b.asset_id === rec.data.asset_id && b.source_run === id);
    if (row?.status !== 'scheduled' || row.caption !== text) throw new Error(`not scheduled: ${row?.li_result || 'no calendar row for this run'}`);
    s.result = row.li_result;
  });
  await rec.finish(o.live ? 'scheduled' : 'dry_run_ok');
  console.log(`${rec.data.status} ${id}`);
}

async function approve(rec, o) {
  const slot = await slotFrom(o.slot);
  const asset = JSON.parse(await readFile(join(ROOT, 'db', 'assets.json'), 'utf8')).find((a) => a.asset_id === rec.data.asset_id);
  const ok = await askApproval(rec, slot, { text: await rec.getText('02-openai'), media: asset?.media_path || 'not found' });
  console.log(ok ? `approved ${rec.data.run_id}` : 'not approved, nothing will be posted');
}

async function main() {
  const { values: o, positionals: [mode] } = parseArgs({ allowPositionals: true, options: { asset: { type: 'string' }, run: { type: 'string' }, slot: { type: 'string' }, 'claude-model': { type: 'string' }, live: { type: 'boolean', default: false } } });
  const cfg = await loadConfig();
  if (mode === 'draft' && o.asset) return void await draft(o, cfg);
  if (mode === 'publish' && o.run) return publish(await RunRecord.open(o.run), o);
  if (mode === 'approve' && o.run) return approve(await RunRecord.open(o.run), o);
  if (mode === 'run' && o.asset) {
    if (o.live) throw new Error('run never posts. Review it, then: approve, then: publish --live');
    await slotFrom(o.slot);
    const rec = await draft(o, cfg);
    await publish(rec, o);
    await rec.finish('waiting_for_review');
    console.log(`\n${await rec.getText('02-openai')}\n\nwaiting for human review: node pipeline/social/run.mjs approve --run ${rec.data.run_id} --slot "${o.slot}"`);
    return;
  }
  throw new Error('usage: draft --asset ID | publish --run ID --slot "YYYY-MM-DD HH:MM" [--live] | run --asset ID --slot ... | approve --run ID --slot ...');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
