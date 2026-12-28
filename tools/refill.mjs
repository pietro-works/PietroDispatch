#!/usr/bin/env node
/**
 * refill.mjs: keeps Buffer's ten places filled from the posts that wait in the calendar. A LaunchAgent runs it once a day.
 * It only calls publish.mjs, sync first and then send, so every rule and the calendar lock stay there (PACS0007).
 * Pictures that Google Drive keeps online only are downloaded before the send, because publish.mjs gives up on a slow file.
 * Quiet when all is well. A post that failed since the last run, or one that is still waiting and due within
 * three days, shows a notification on this Mac, and so does a run that breaks.
 * The LaunchAgent needs MaterializeDatalessFiles: without it macOS refuses a background job every file that is online only.
 */
import { spawnSync, execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMIT } from './buffer.mjs';
import { loadCalendar } from './slot-engine.mjs';

const PUBLISH = join(dirname(fileURLToPath(import.meta.url)), 'publish.mjs');
const DAY = 864e5;
const run = (mode) => {
  const { stdout } = spawnSync(process.execPath, [PUBLISH, mode], { encoding: 'utf8', timeout: 20 * 60e3 });
  const result = JSON.parse(String(stdout).match(/^RESULT (.+)$/m)?.[1] || '{"ok":false,"error":"It stopped without an answer."}');
  console.log(`${new Date().toISOString()} ${mode}: ${result.message || result.error}`);
};
const failed = (rows) => new Set(rows.filter((b) => b.status === 'failed').map((b) => `${b.asset_id} ${b.slot_iso}`));

const tell = (text) => {
  console.log(`needs a look: ${text}`);
  if (!process.env.BUFFER_TEST_URL) execFileSync('/usr/bin/osascript', ['-e', `display notification "Posts: ${text}. Open Studio, Schedule." with title "Pietro Studio"`]);
};
process.on('uncaughtException', (e) => { console.error(e); tell('the daily refill could not run'); process.exit(1); });

const before = failed(await loadCalendar());
run('sync');
const next = (await loadCalendar()).filter((b) => b.status === 'waiting').sort((a, b) => Date.parse(a.slot_iso) - Date.parse(b.slot_iso)).slice(0, LIMIT);
for (const b of next) spawnSync('/bin/cat', [b.media_path], { stdio: 'ignore', timeout: 5 * 60e3 });
run('send');
const rows = await loadCalendar();
const lost = [...failed(rows)].filter((k) => !before.has(k)).length;
const late = rows.filter((b) => b.status === 'waiting' && Date.parse(b.slot_iso) < Date.now() + 3 * DAY).length;
if (lost || late) tell([lost && `${lost} failed`, late && `${late} due soon and not in Buffer yet`].filter(Boolean).join(', '));
