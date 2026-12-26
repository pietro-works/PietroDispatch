/**
 * Human in the loop. A live booking of a rewritten post (run.mjs) needs both:
 *   1. config.safety.allowLive === true (ships false)
 *   2. a person's approval of this exact text at this exact time: run.mjs approve
 * Editing the text or changing the slot voids the approval.
 */
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config.mjs';
import { RunRecord, sha256 } from './records.mjs';

export function checkLive(safety, booking, record) {
  if (safety?.allowLive !== true) throw new Error('safeguard on: safety.allowLive is false in pipeline/social/config.json, nothing was posted');
  const a = record?.approval;
  if (!a) throw new Error(`not approved by a person: ${booking.asset_id}`);
  if (record.asset_id !== booking.asset_id || a.text_sha256 !== sha256(booking.caption) || a.slot_iso !== booking.slot_iso) throw new Error(`approval does not match this post, text or time: ${booking.asset_id}`);
}

/** Called by publish.mjs before it writes the calendar or opens the browser. */
export async function assertLiveAllowed(bookings, { safety, open = (id) => RunRecord.open(id) } = {}) {
  const s = safety || (await loadConfig()).safety;
  for (const b of bookings) checkLive(s, b, b.source_run && s.allowLive === true ? (await open(b.source_run)).data : null);
}

/** Shows the post and waits for a typed yes. Needs a real terminal, so a script cannot approve by accident. */
export async function askApproval(rec, slot, { text, media }, io = process) {
  if (!io.stdin.isTTY) throw new Error('approval needs a person at a terminal');
  io.stdout.write(`\n${text}\n\n---\npost:  ${rec.data.asset_id}\nimage: ${media}\ntime:  ${slot.slot_local}\n\n`);
  const rl = createInterface({ input: io.stdin, output: io.stdout });
  const answer = await rl.question('Read it all? Type "approve" to allow this post, anything else to stop: '); rl.close();
  if (answer.trim().toLowerCase() !== 'approve') { delete rec.data.approval; await rec.finish('rejected'); return false; }
  rec.data.approval = { at: new Date().toISOString(), text_sha256: sha256(text), ...slot };
  await rec.finish('approved');
  return true;
}
