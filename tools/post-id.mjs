#!/usr/bin/env node
/**
 * Short, permanent post IDs. An ID is derived from asset_id, so nothing extra is stored and a
 * rescan never changes it.
 *
 *   npm run post                    every upcoming booking with its ID
 *   npm run post -- cloudflare      search by words, newest first
 *   npm run post -- 1a2b3c4d        show one post: caption, file and bookings
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DB = join(dirname(fileURLToPath(import.meta.url)), '..', 'db');
const read = async (name) => JSON.parse(await readFile(join(DB, name), 'utf8'));

export const postId = (assetId) => createHash('sha256').update(assetId).digest('hex').slice(0, 8);

/** Finds exactly one post, by ID or full asset_id. Never guesses between two. */
export async function findPost(id, assets) {
  const want = String(id).trim();
  const hits = (assets || await read('assets.json')).filter((a) => a.asset_id === want || postId(a.asset_id) === want.toLowerCase());
  if (hits.length !== 1) throw new Error(hits.length ? `post ID ${want} matches ${hits.length} posts; use the full asset_id` : `no post with ID ${want}; search with: npm run post -- <words>`);
  return hits[0];
}

async function main() {
  const words = process.argv.slice(2).join(' ').trim();
  const [assets, calendar] = await Promise.all([read('assets.json'), read('calendar.json')]);
  const booked = (a) => calendar.filter((c) => c.asset_id === a.asset_id).map((c) => `${c.slot_local} (${c.status})`).join(', ') || 'not booked';
  if (!words) {
    const titles = new Map(assets.map((a) => [a.asset_id, a.title || a.slug]));
    const next = calendar.filter((c) => Date.parse(c.slot_iso) > Date.now() && c.status !== 'failed').sort((a, b) => a.slot_iso.localeCompare(b.slot_iso));
    for (const c of next) console.log(`${postId(c.asset_id)}  ${c.slot_local.slice(0, 16)}  ${c.type.padEnd(9)} ${titles.get(c.asset_id) || c.title || c.asset_id}`);
    console.log(`\n${next.length} upcoming. Search everything: npm run post -- <words>`); return;
  }
  const one = await findPost(words, assets).catch(() => null);
  if (one) { console.log(`${postId(one.asset_id)}  ${one.asset_id}\nkind: ${one.kind}\nfile: ${one.media_path}\nbooked: ${booked(one)}\n\n${one.caption}`); return; }
  const terms = words.toLowerCase().split(/\s+/);
  const hits = assets.filter((a) => { const t = `${a.asset_id} ${a.title || ''} ${a.caption || ''}`.toLowerCase(); return terms.every((w) => t.includes(w)); })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (!hits.length) throw new Error(`no post matches: ${words}`);
  for (const a of hits.slice(0, 20)) console.log(`${postId(a.asset_id)}  ${a.asset_id}  ${booked(a)}`);
  if (hits.length > 20) console.log(`... ${hits.length - 20} more, add a word`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
