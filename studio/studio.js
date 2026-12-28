/* What every Studio page shares: reading posts, dates in the studio's own time zone, the ambient light, the toast. */
export const $ = (id) => document.getElementById(id);
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const NAMES = { news: 'News', slides: 'Slides', fluxogram: 'Fluxogram', quote: 'Quote', tutorial: 'Tutorial', article: 'Article' };
/** Every maker: its type, its name, its page. The hub and the design system both show this list. */
export const MAKERS = [['news', 'News', 'news.html'], ['slides', 'Slides', 'slides.html'], ['fluxogram', 'Fluxogram', 'fluxogram.html'], ['article', 'Article', 'article.html'],
  ['tutorial', 'Tutorial', 'tutorial.html'], ['quote', 'Quote', 'quote.dark.html'], ['banner', 'Banner', 'linkedin-banner.dark.html'], ['report', 'Report', 'pdf-report/showcase.html']];
export const DAY = { weekday: 'short', day: 'numeric', month: 'short' }, HM = { hour: '2-digit', minute: '2-digit' };

let tz = 'Europe/Warsaw';
export const setZone = (z) => { tz = z || tz; };
export const fmt = (t, o) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(t)).replace(',', '');
/** An instant as the studio's wall clock, YYYY-MM-DDTHH:MM. */
export const wall = (t) => new Date(t).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16).replace(' ', 'T');
/** A wall clock as words. It is already studio time, so no zone is applied to it. */
export const wallWords = (w) => { const d = new Date(`${w}:00Z`), f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d).replace(',', ''); return `${f(DAY)} · ${f(HM)}`; };
export const dayWord = (t) => { const k = fmt(t, DAY); return k === fmt(Date.now(), DAY) ? 'Today' : k === fmt(Date.now() + 864e5, DAY) ? 'Tomorrow' : k; };

export const BOOKED = new Set(['waiting', 'pending', 'scheduled']);
/** The version that speaks for a story: one going out, then one that went out, then the first. */
export const lead = (s) => s.versions.find((v) => BOOKED.has(v.status)) || s.versions.find((v) => v.status === 'posted') || s.versions.find((v) => v.status === 'failed') || s.versions[0];
export const upcoming = (stories) => stories.flatMap((s) => s.versions.filter((v) => BOOKED.has(v.status)).map((v) => ({ s, v }))).sort((a, b) => a.v.slot_iso.localeCompare(b.v.slot_iso));
/** Where a story sits: on a shelf, or neither when it is booked. A failed try is ready again. */
export const shelf = (s) => ({ ready: 'ready', failed: 'ready', posted: 'posted' })[lead(s).status];
/** How many of Buffer's places are taken. A waiting post holds none yet. */
export const placesUsed = (stories) => upcoming(stories).filter((x) => x.v.provider === 'buffer' && x.v.status !== 'waiting').length;
/** A line a person would say. News cards open with their point; everything else has a real title. */
export const headline = (s, v = lead(s)) => (s.type === 'news' ? v.caption.replace(/^[^\p{L}\p{N}"“]+/u, '').split(/(?<=[.!?:])\s|\n/)[0] : '') || v.title || s.title;

export async function load() {
  const r = await fetch('/api/data', { cache: 'no-store' });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  setZone(d.tz); return d;
}

const layers = [];
/** Lights the room with a picture: a blurred copy of it fades in behind the page. */
export function light(url) {
  const room = document.querySelector('.light'); if (!room) return;
  if (!layers.length) for (let i = 0; i < 2; i += 1) layers.push(room.appendChild(el('i')));
  if (layers[0].dataset.url === url) return;
  layers.reverse(); layers[0].dataset.url = url; layers[0].style.backgroundImage = `url("${url}")`;
  layers[0].className = 'on'; layers[1].className = '';
}

export function toast(text, ms = 3200) {
  const t = $('toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms);
}
/** Puts a question where the button was. No has the focus and Yes needs a moment, so a double click or a held Enter can never answer it. */
export function sure(button, words, yes, go) {
  button.onclick = () => {
    const a = el('div', 'ask'), y = el('button', 'yes', yes), n = el('button', '', 'No'), asked = Date.now(); a.append(el('span', '', words), y, n); button.replaceWith(a); n.focus();
    n.onclick = () => { a.replaceWith(button); button.focus(); };
    y.onclick = (e) => { if (e.detail > 1 || Date.now() - asked < 500) return; a.replaceWith(button); go(); };
  };
}
/** Runs a change as one movement where the browser can, at once where it cannot. */
export function move(change) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion:reduce)').matches) return void change();
  const t = document.startViewTransition(change); t.ready.catch(() => {}); t.finished.catch(() => {});   // a hidden tab skips the movement, never the change
}
