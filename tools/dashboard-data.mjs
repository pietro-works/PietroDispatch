/**
 * dashboard-data.mjs — what Studio shows: every indexed post joined with its calendar rows. Reads only.
 *
 * A story is one piece of content; its versions (asset IDs ending in :v1, :v2) sit together. A version's
 * status is worked out here, never written back: ready, waiting, pending, scheduled, posted or failed.
 */
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMIT } from './buffer.mjs';
import { postId } from './post-id.mjs';
import { loadSlots, loadCalendar, isNative } from './slot-engine.mjs';

const DB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'db');

/** The address Studio serves a file of pietro-works-env at (studio-server.mjs MOUNTS). */
const url = (path) => path.slice(path.lastIndexOf('/pietro-works-env/') + 17).split('/').map(encodeURIComponent).join('/');

/** Full-size pictures of a post. A deck shows its slides, because a page cannot page through the PDF. */
async function media(a) {
  if (a.kind !== 'document') return [url(a.media_path)];
  const dir = dirname(a.media_path);
  const slides = (await readdir(dir).catch(() => [])).filter((n) => /^post-\d+\.png$/.test(n)).sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
  return slides.map((n) => url(join(dir, n)));
}

function read(b, now) {
  const past = Date.parse(b.slot_iso) < now;
  if (b.status === 'waiting' && past) return { ...b, status: 'failed', li_result: 'Its time passed before Buffer had a free place.' };
  if (isNative(b)) return { ...b, status: past ? 'posted' : 'scheduled', provider: 'linkedin' };   // LinkedIn does not report back: past means posted
  return { ...b, provider: b.status === 'failed' ? '' : 'buffer' };
}

/** Of several rows, the one that matters: what is still going out (soonest), then what went out last, then the last failure. */
function current(rows) {
  const time = (b) => Date.parse(b.slot_iso);
  return rows.filter((b) => !['posted', 'failed'].includes(b.status)).sort((a, b) => time(a) - time(b))[0]
    || rows.filter((b) => b.status === 'posted').sort((a, b) => time(b) - time(a))[0]
    || rows.at(-1);
}

export async function buildStories() {
  const [assets, calendar, slots, synced] = await Promise.all([
    readFile(join(DB_DIR, 'assets.json'), 'utf8').then(JSON.parse), loadCalendar(), loadSlots(),
    readFile(join(DB_DIR, 'synced.json'), 'utf8').then(JSON.parse, () => ({})),
  ]);
  const now = Date.now(); const rowsOf = new Map(); const stories = new Map();
  for (const b of calendar) { if (!rowsOf.has(b.asset_id)) rowsOf.set(b.asset_id, []); rowsOf.get(b.asset_id).push(read(b, now)); }
  const pictures = await Promise.all(assets.map(media));
  assets.forEach((a, i) => {
    const key = a.asset_id.replace(/:v\d+$/, ''); const b = current(rowsOf.get(a.asset_id) || []);
    if (!stories.has(key)) stories.set(key, { key, type: a.type, title: a.title || a.slug, manual_only: Boolean(a.manual_only), versions: [] });
    stories.get(key).versions.push({
      post_id: postId(a.asset_id), asset_id: a.asset_id, title: a.title || a.slug, caption: (b && !(b.status === 'failed' && b.source_run) && b.caption) || a.caption || '',   // the words last chosen for it; a rewrite needs a new approval
      status: b?.status || 'ready', provider: b?.provider || '', slot_iso: b?.slot_iso || '', why: b?.status === 'failed' || (b?.provider === 'buffer' && b.status !== 'scheduled') ? String(b.li_result || b.error || 'No reason was recorded.').slice(0, 160) : '',
      link: b?.link || '', thumb: a.thumb_rel ? `/db/${a.thumb_rel}` : '', media: pictures[i],
    });
  });
  return { tz: slots.timezone, now: new Date(now).toISOString(), limit: LIMIT, synced_at: synced.synced_at || null, stories: [...stories.values()] };
}
