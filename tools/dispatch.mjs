#!/usr/bin/env node
/**
 *   npm run dispatch -- <post_id>             shows the post and its time, asks once, books it
 *   npm run dispatch -- <post_id> --override  posts it right now: no question, even if it is already booked
 *
 * Books on LinkedIn in a visible Chrome window through publish.mjs, which owns the calendar.
 * --override leaves an earlier booking in place, so that one still goes out too. safety.allowLive false
 * in pipeline/social/config.json still stops everything.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../pipeline/social/config.mjs';
import { findPost } from './post-id.mjs';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const LIVE = ['pending', 'scheduled', 'verified'];

const publish = (...args) => new Promise((res, rej) => {
  spawn(process.execPath, [join(TOOLS, 'publish.mjs'), ...args], { stdio: 'inherit' })
    .on('error', rej).on('exit', (code) => (code === 0 ? res() : rej(new Error(`publisher stopped with code ${code}`))));
});

const liveBooking = async (assetId) => JSON.parse(await readFile(join(TOOLS, '..', 'db', 'calendar.json'), 'utf8'))
  .find((c) => c.asset_id === assetId && LIVE.includes(c.status));

async function confirm(question) {
  if (!process.stdin.isTTY) throw new Error('run this in a terminal: it asks before booking');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`\n${question} (y/n) `)).trim().toLowerCase();
  rl.close();
  return answer === 'y';
}

async function main() {
  const args = process.argv.slice(2); const ids = args.filter((a) => a !== '--override');
  const override = args.length !== ids.length || process.env.npm_config_override === 'true';   // npm keeps --override for itself when "--" is left out
  if (ids.length !== 1) throw new Error('usage: npm run dispatch -- <post_id> [--override]     (npm run post lists the IDs)');
  const post = await findPost(ids[0]); const old = await liveBooking(post.asset_id);
  console.log(`${post.asset_id}\n${post.media_path}\n\n${post.caption}\n`);
  if (old) console.log(`Already booked for ${old.slot_local}.`);
  if (old && !override) { console.log(`Nothing was done. To post it now anyway: npm run dispatch -- ${ids[0]} --override`); return; }
  if (!(await loadConfig()).safety.allowLive) { console.log('safety.allowLive is false in pipeline/social/config.json: nothing was booked.'); return; }
  if (!override) {
    await publish('apply', '--ids', post.asset_id, '--dry-run');
    if (!await confirm('Book this on LinkedIn?')) { console.log('Stopped. Nothing was booked.'); return; }
  }
  if (old) console.log(`That booking stays, so it will also go out then. To cancel it: node tools/publish.mjs unschedule --ids "${post.asset_id}"`);
  await publish('apply', '--ids', post.asset_id, '--headful', ...(override ? ['--override'] : []));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
