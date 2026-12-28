/**
 * Booking through Buffer, end to end, against a stand-in Buffer on this machine. Every test runs a copy of tools/
 * and pipeline/ with its own db/, so the real calendar, Buffer and LinkedIn are never involved.
 * The check that matters most is how many posts the stand-in received.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PNG = Buffer.from('89504e470d0a1a0a0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const HOUR = 3600e3;
const iso = (ms) => new Date(Math.ceil((Date.now() + ms) / 60e3) * 60e3).toISOString().replace('.000Z', 'Z');
const local = (s) => new Date(s).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 16).replace(' ', 'T');
const row = (asset_id, slot_iso, status = 'scheduled', more = {}) => ({ asset_id, type: 'news', kind: 'image', title: 'T', media_path: '', caption: `old ${asset_id}`, slot_local: `${local(slot_iso).replace('T', ' ')} Europe/Warsaw`, slot_iso, status, attempts: 1, li_result: '', updated_at_utc: new Date(Date.now() - HOUR).toISOString(), ...more });

/** Stand-in Buffer. `is` holds the faults switched on for a test. */
async function fakeBuffer() {
  const f = { posts: [], calls: [], uploads: [], is: {} };
  const answer = (res, body, code = 200, head = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...head }); res.end(JSON.stringify(body)); };
  const ops = {
    createPost(i) {
      if (f.is.full || (i.mode !== 'shareNow' && f.posts.filter((p) => p.status === 'scheduled').length >= 10)) return { __typename: 'LimitReachedError', message: 'limit reached' };
      if (f.is.refuse) return { __typename: 'InvalidInputError', message: 'bad text' };
      const post = { id: `p${f.posts.length + 1}`, status: i.mode === 'shareNow' ? 'sending' : 'scheduled', text: i.text, dueAt: i.dueAt || new Date().toISOString(), sentAt: null, createdAt: new Date().toISOString(), externalLink: null, error: null, assets: f.is.noPicture ? [] : [{ type: Object.keys(i.assets[0])[0] }], input: i };
      f.posts.push(post); return { __typename: 'PostActionSuccess', post: { ...post } };
    },
    editPost(i) { const p = f.posts.find((x) => x.id === i.id); if (!p) return { __typename: 'NotFoundError', message: 'no such post' }; if ('text' in i) p.text = i.text; if (i.dueAt) p.dueAt = i.dueAt; return { __typename: 'PostActionSuccess', post: { ...p } }; },
    publishPostNow(i) { const p = f.posts.find((x) => x.id === i.id); if (!p) return { __typename: 'NotFoundError', message: 'no such post' }; if (f.is.refuse || p.status === 'sent') return { __typename: 'UnauthorizedError', message: 'not allowed' }; p.status = 'sending'; return { __typename: 'PostActionSuccess', post: { ...p } }; },
    deletePost(i) { const n = f.posts.findIndex((x) => x.id === i.id); if (n < 0) return { __typename: 'VoidMutationError', message: 'gone' }; f.posts.splice(n, 1); return { __typename: 'DeletePostSuccess' }; },
  };
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
    assert.equal(req.headers.authorization, 'Bearer test');   // the real key never reaches a stand-in
    if (Number(f.is.locked)) return answer(res, {}, f.is.locked);
    if (f.is.busy) return answer(res, {}, 429, { 'Retry-After': '120' });
    if (req.url === '/uploads') { f.uploads.push({ size: body.length, meta: req.headers['upload-metadata'] }); return answer(res, { id: `a${f.uploads.length}`, status: f.is.processing ? 'processing' : 'ready' }, 201); }
    const { query, variables: { input } } = JSON.parse(body); const op = /createPost|editPost|publishPostNow|deletePost|posts\(|post\(|assets\(/.exec(query)[0];
    f.calls.push(op);
    if (f.is.locked) return answer(res, { errors: [{ message: 'no', extensions: { code: f.is.locked } }], data: null });
    if (f.is.busyOn === op) return answer(res, {}, 429);
    if (op === 'assets(') return answer(res, { data: { assets: { edges: [{ node: { id: input.ids[0], status: f.is.processing } }] } } });
    if (op === 'posts(') return answer(res, { data: { posts: { pageInfo: { hasNextPage: false, endCursor: null }, edges: f.posts.filter((p) => p.createdAt >= input.filter.createdAt.start).map((node) => ({ node })) } } });
    if (op === 'post(') { const p = f.posts.find((x) => x.id === input.id); if (p?.status === 'sending' && !f.is.slow) Object.assign(p, f.is.linkedinRefuses ? { status: 'error', error: { message: 'token expired' } } : { status: 'sent', sentAt: new Date().toISOString(), externalLink: 'https://www.linkedin.com/x' }); return p ? answer(res, { data: { post: p } }) : answer(res, { errors: [{ message: 'Post not found', extensions: { code: 'NOT_FOUND' } }], data: null }); }
    const out = ops[op](input);
    if (f.is.hang === op) return undefined;   // it did the work and never says so
    return answer(res, { data: { out } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  f.url = `http://127.0.0.1:${server.address().port}`; f.close = () => { server.closeAllConnections(); server.close(); };
  return f;
}

/** A private copy of the repo's code with three news posts, one deck and one quote. */
async function studio(t, rows = []) {
  const base = await mkdtemp(join(tmpdir(), 'buffer-')); const dir = join(base, 'pietro-works-env', 'stack', 'pietro-dispatch'); const media = join(base, 'pietro-works-env', 'queue', 'x');
  const f = await fakeBuffer(); let server;
  t.after(async () => { f.close(); server?.kill(); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  await mkdir(join(dir, 'db'), { recursive: true }); await mkdir(media, { recursive: true });
  await cp(join(ROOT, 'tools'), join(dir, 'tools'), { recursive: true }); await cp(join(ROOT, 'pipeline'), join(dir, 'pipeline'), { recursive: true }); await cp(join(ROOT, 'package.json'), join(dir, 'package.json'));
  await writeFile(join(dir, 'tools', 'scan-assets.mjs'), 'export const indexFolder = 0; if (process.argv[1].endsWith("scan-assets.mjs")) { process.exitCode = process.env.SCAN_FAILS ? 1 : 0; if (process.env.SCAN_HANGS) setInterval(() => {}, 1e3); }');   // the real one reads the whole Drive
  await writeFile(join(media, 'a.png'), PNG); await writeFile(join(media, 'slides.pdf'), PDF); await writeFile(join(media, 'post-01.png'), PNG); await writeFile(join(media, 'post-02.png'), PNG);
  const asset = (asset_id, type = 'news', more = {}) => ({ asset_id, type, kind: 'image', date: '2026-12-01', slug: 's', title: `Title ${asset_id}`, caption: `Caption ${asset_id}`, media_path: join(media, 'a.png'), thumb_rel: 'thumbs/a.jpg', ...more });
  const db = (name) => join(dir, 'db', name);
  await writeFile(db('assets.json'), JSON.stringify([...'abcdefghijklmn'].map((x) => asset(`news:${x}:v1`)).concat(asset('news:a:v2'), asset('news:gone:v1', 'news', { media_path: join(media, 'missing.png') }), asset('slides:d', 'slides', { kind: 'document', title: 'LOOP #001', media_path: join(media, 'slides.pdf') }), asset('quote:001', 'quote'), asset('article:z:v1', 'article', { manual_only: true }))));
  await writeFile(db('calendar.json'), JSON.stringify(rows)); await cp(join(ROOT, 'db', 'slots.json'), db('slots.json')).catch(() => writeFile(db('slots.json'), JSON.stringify({ timezone: 'Europe/Warsaw', min_lead_hours: 18, window_days: 89, pools: [{ parity: 'odd', times: ['09:00', '17:00'], types: ['news', 'slides'], managed: true }] })));
  const env = { ...process.env, BUFFER_TEST_URL: f.url, BUFFER_API_KEY: 'real-key-must-not-leave' };
  const start = (args, plan, extra = {}) => { const p = spawn(process.execPath, [join(dir, 'tools', 'publish.mjs'), ...args], { env: { ...env, ...extra }, timeout: 30e3, killSignal: 'SIGKILL' }); let log = ''; for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; }); p.stdin.on('error', () => {}).end(plan ? JSON.stringify(plan) : ''); p.finished = new Promise((r) => p.on('close', (code) => { const m = /^RESULT (.*)$/m.exec(log); r({ code, log, ...(m ? JSON.parse(m[1]) : {}) }); })); return p; };
  const s = {
    f, dir, picture: join(media, 'a.png'), start, run: (args, plan, extra) => start(args, plan, extra).finished, calendar: async () => JSON.parse(await readFile(db('calendar.json'), 'utf8')), setCalendar: (r) => writeFile(db('calendar.json'), JSON.stringify(r)), lock: db('calendar.json.lock'),
    book: (id, slot_iso, more = {}) => s.run(['apply-plan', '--plan', '-'], [{ asset_id: id, slot_iso, ...more }]), now: (id, more = {}) => s.run(['apply-plan', '--plan', '-'], [{ asset_id: id, now: true, ...more }]), off: () => writeFile(join(dir, 'pipeline', 'social', 'config.json'), JSON.stringify({ ...JSON.parse(offConfig), safety: { allowLive: false } })),
    async serve(extra = {}) {
      const port = 20000 + Math.floor(Math.random() * 20000);
      server = spawn(process.execPath, [join(dir, 'tools', 'studio-server.mjs'), '--port', String(port), '--no-open'], { env: { ...env, ...extra } });
      const url = await new Promise((r, no) => { server.stdout.on('data', (d) => { const m = /on (http:\S+)\//.exec(d); if (m) r(m[1]); }); server.stderr.on('data', (d) => no(new Error(String(d)))); });
      const call = async (path, body, head = {}) => { const res = await fetch(url + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', ...head }, body: JSON.stringify(body) }); return { status: res.status, head: res.headers, ...(res.headers.get('content-type')?.includes('json') ? await res.json() : {}) }; };
      return { url, call };
    },
  };
  return s;
}
const offConfig = await readFile(join(ROOT, 'pipeline', 'social', 'config.json'), 'utf8');
const only = async (s) => { const c = await s.calendar(); assert.equal(c.length, 1); return c[0]; };

test('a picture is booked at its time, with its caption and image', async (t) => {
  const s = await studio(t); const when = iso(5 * HOUR); const r = await s.book('news:a:v1', when);
  assert.ok(r.ok, r.log); assert.match(r.message, /^Goes out /);
  const b = await only(s); assert.deepEqual([b.status, b.buffer_post_id, b.slot_iso], ['scheduled', 'p1', when]);
  const { input } = s.f.posts[0]; assert.deepEqual([input.text, input.dueAt, input.mode, input.schedulingType, input.assets], ['Caption news:a:v1', when, 'customScheduled', 'automatic', [{ image: { id: 'a1' } }]]);
  assert.equal(s.f.uploads[0].size, PNG.length); assert.ok(!s.f.uploads[0].meta.includes(Buffer.from('/').toString('base64')));
});

test('a deck goes out as a PDF with its title', async (t) => {
  const s = await studio(t); assert.ok((await s.book('slides:d', iso(5 * HOUR))).ok);
  assert.deepEqual(s.f.posts[0].input.assets, [{ document: { id: 'a1', title: 'LOOP #001' } }]);
});

test('refusals send nothing and write nothing', async (t) => {
  const when = iso(5 * HOUR); const s = await studio(t, [row('news:b:v1', when), row('news:c:v1', iso(-48 * HOUR), 'scheduled', { caption: 'Said before' })]);
  const cases = [['news:a:v1', iso(10 * 60e3), {}, /30 minutes/], ['news:a:v1', when.replace('Z', '.000Z'), {}, /already has that time/], ['news:b:v1', iso(9 * HOUR), {}, /already booked/], ['news:c:v1', iso(9 * HOUR), {}, /already went out/],
    ['news:a:v1', iso(9 * HOUR), { caption_override: 'Said  before\n' }, /already uses this caption/], ['news:a:v1', iso(9 * HOUR), { caption_override: 'x'.repeat(3001) }, /3001 characters/], ['news:a:v1', iso(9 * HOUR), { caption_override: '  ' }, /no caption/], ['news:gone:v1', iso(9 * HOUR), {}, /file is missing\.$/], ['article:z:v1', iso(9 * HOUR), {}, /by hand/], ['nope', iso(9 * HOUR), {}, /not in the index/], ['news:a:v1', 'never', {}, /no valid time/]];
  for (const [id, slot, more, why] of cases) { const r = await s.book(id, slot, more); assert.equal(r.ok, false, id); assert.match(r.error, why); assert.equal(r.code, 1); assert.ok(!r.error.includes(tmpdir())); }
  assert.equal((await s.calendar()).length, 2); assert.equal(s.f.calls.length + s.f.uploads.length, 0);
});

test('Buffer full: the post waits, Send moves it in, and nothing is sent by a sync', async (t) => {
  const s = await studio(t); s.f.is.full = true;
  const r = await s.book('news:a:v1', iso(5 * HOUR)); assert.ok(r.ok, r.log); assert.match(r.message, /waits for a free place/); assert.equal((await only(s)).status, 'waiting');
  assert.equal((await s.book('news:a:v1', iso(8 * HOUR))).ok, false);
  s.f.is.full = false; await s.run(['sync']); assert.equal(s.f.posts.length, 0);
  const sent = await s.run(['send']); assert.ok(sent.ok, sent.log); assert.equal((await only(s)).status, 'scheduled'); assert.equal(s.f.posts.length, 1);
});

test('ten booked: the eleventh waits without an upload, and a batch goes soonest first', async (t) => {
  const ten = Array.from({ length: 9 }, (_, i) => row(`x${i}`, iso((20 + i) * HOUR), 'scheduled', { buffer_post_id: `old${i}` }));
  const s = await studio(t, ten);
  const r = await s.run(['apply-plan', '--plan', '-'], [{ asset_id: 'news:a:v1', slot_iso: iso(9 * HOUR) }, { asset_id: 'news:b:v1', slot_iso: iso(6 * HOUR) }, { asset_id: 'news:c:v1', slot_iso: iso(5 * HOUR) }]);
  assert.match(r.message, /1 booked, 2 waiting/); assert.equal(s.f.uploads.length, 1);
  assert.match((await s.run(['send'])).error, /still full/);
  await s.setCalendar((await s.calendar()).filter((b) => b.asset_id !== 'x0')); await s.run(['send']);
  assert.deepEqual(s.f.posts.map((p) => p.text), ['Caption news:a:v1', 'Caption news:c:v1']);
});

test('a waiting post whose time passed fails and is not sent', async (t) => {
  const s = await studio(t, [row('news:a:v1', iso(-HOUR), 'waiting')]);
  const r = await s.run(['send']); assert.match(r.message, /passed/); assert.equal((await only(s)).status, 'failed'); assert.equal(s.f.posts.length, 0);
});

test('Buffer books it but never answers: blocked until sync finds it, never a second post', async (t) => {
  const s = await studio(t); s.f.is.hang = 'createPost';
  const r = await s.book('news:a:v1', iso(5 * HOUR)); assert.equal(r.ok, false); assert.match(r.error, /may be booked/); assert.equal((await only(s)).status, 'pending');
  s.f.is.hang = ''; assert.match((await s.book('news:a:v1', iso(7 * HOUR))).error, /no clear answer/); assert.match((await s.now('news:a:v1')).error, /no clear answer/);
  assert.ok((await s.run(['sync'])).ok); const b = await only(s); assert.deepEqual([b.status, b.buffer_post_id], ['scheduled', 'p1']); assert.equal(s.f.posts.length, 1);
});

test('an unanswered send that never arrived waits again, but only after a few minutes', async (t) => {
  const s = await studio(t, [row('news:a:v1', iso(5 * HOUR), 'pending', { attempted_at: new Date().toISOString() })]);
  await s.run(['sync']); assert.equal((await only(s)).status, 'pending');
  await s.setCalendar([row('news:a:v1', iso(5 * HOUR), 'pending', { attempted_at: new Date(Date.now() - 6 * 60e3).toISOString() })]);
  await s.run(['sync']); assert.equal((await only(s)).status, 'waiting');
});

test('too many calls: the post keeps its time and the batch stops', async (t) => {
  const s = await studio(t); s.f.is.busy = true;
  const r = await s.run(['apply-plan', '--plan', '-'], [{ asset_id: 'news:a:v1', slot_iso: iso(5 * HOUR) }, { asset_id: 'news:b:v1', slot_iso: iso(6 * HOUR) }]);
  assert.match(r.message, /2 waiting/); assert.deepEqual((await s.calendar()).map((b) => b.status), ['waiting', 'waiting']);
  assert.match((await s.now('news:c:v1')).error, /no more calls/); assert.equal((await s.calendar()).find((b) => b.asset_id === 'news:c:v1').status, 'failed');
  assert.match((await s.run(['sync'])).message || '', /Synced/);
});

test('a file Buffer never finishes waits, a refusal and a lost picture end as failed', async (t) => {
  const s = await studio(t); const last = async () => (await s.calendar()).at(-1);
  s.f.is.processing = 'processing'; assert.match((await s.book('news:a:v1', iso(5 * HOUR))).message, /still working/); assert.equal((await last()).status, 'waiting'); await s.setCalendar([]); assert.equal(s.f.posts.length, 0);
  s.f.is.processing = ''; s.f.is.refuse = true; assert.match((await s.book('news:a:v1', iso(5 * HOUR))).error, /bad text/); assert.equal((await s.calendar()).length, 1);
  s.f.is.refuse = false; s.f.is.noPicture = true; assert.match((await s.book('news:a:v1', iso(5 * HOUR))).error, /without the picture/); assert.equal(s.f.posts.length, 0);
  s.f.is.noPicture = false; assert.ok((await s.book('news:a:v1', iso(5 * HOUR))).ok); assert.equal(s.f.posts.length, 1);
});

test('killed in the middle: the dead run gives up its lock, and sync finds the post', async (t) => {
  const s = await studio(t); s.f.is.hang = 'createPost';
  const p = s.start(['apply-plan', '--plan', '-'], [{ asset_id: 'news:a:v1', slot_iso: iso(5 * HOUR) }]);
  while (!s.f.posts.length) await new Promise((r) => { setTimeout(r, 5); });
  p.kill('SIGKILL'); await p.finished; assert.equal(Number(await readlink(s.lock)), p.pid); s.f.is.hang = '';
  const r = await s.run(['sync']); assert.ok(r.ok, r.log); assert.equal((await only(s)).status, 'scheduled'); await assert.rejects(readlink(s.lock));
});

test('two runs at once book one post', async (t) => {
  const s = await studio(t); const rs = await Promise.all([s.book('news:a:v1', iso(5 * HOUR)), s.book('news:a:v1', iso(6 * HOUR))]);
  assert.equal(rs.filter((r) => r.ok).length, 1); assert.equal(s.f.posts.length, 1); await only(s);
});

test('Post now: fresh, booked in Buffer, waiting, and booked inside LinkedIn', async (t) => {
  const native = row('news:d:v1', iso(30 * HOUR), 'scheduled', { caption: 'Caption news:d:v1' }); const s = await studio(t, [native]);
  const a = await s.now('news:a:v1'); assert.equal(a.message, 'Posted on LinkedIn.', a.log); assert.equal((await s.calendar())[1].link, 'https://www.linkedin.com/x'); assert.equal(s.f.posts[0].input.mode, 'shareNow');
  assert.match((await s.now('news:a:v1')).error, /already went out/);
  await s.book('news:b:v1', iso(5 * HOUR)); assert.ok((await s.now('news:b:v1', { caption_override: 'New words' })).ok); assert.deepEqual([s.f.posts.length, s.f.posts[1].text, s.f.posts[1].status], [2, 'New words', 'sent']);
  s.f.is.full = true; await s.book('news:c:v1', iso(6 * HOUR)); const kept = await s.now('news:c:v1'); assert.match(kept.error, /still waiting for/); assert.equal((await s.calendar()).at(-1).status, 'waiting');
  s.f.is.full = false; assert.ok((await s.now('news:c:v1')).ok); assert.equal(s.f.posts.length, 3);
  assert.ok((await s.now('news:d:v1')).ok); assert.equal(s.f.posts.length, 4); const d = (await s.calendar()).filter((b) => b.asset_id === 'news:d:v1'); assert.deepEqual(d.map((b) => b.status), ['scheduled', 'posted']);
  assert.match((await s.now('news:d:v1')).error, /already went out/); assert.equal(s.f.posts.length, 4);
});

test('Post now that LinkedIn refuses fails, and booking again clears it from Buffer first', async (t) => {
  const s = await studio(t); s.f.is.linkedinRefuses = true;
  assert.match((await s.now('news:a:v1')).error, /token expired/); assert.equal((await only(s)).status, 'failed');
  assert.ok((await s.book('news:a:v1', iso(5 * HOUR))).ok); assert.deepEqual(s.f.posts.map((p) => p.status), ['scheduled']); await only(s);
});

test('Post now on a booking Buffer refuses to send leaves the booking alone', async (t) => {
  const s = await studio(t); const when = iso(5 * HOUR); await s.book('news:a:v1', when); s.f.is.refuse = true;
  assert.match((await s.now('news:a:v1')).error, /still booked for/); const b = await only(s); assert.deepEqual([b.status, b.slot_iso, b.post_now], ['scheduled', when, undefined]);
});

test('Post now without an answer is settled by reading the post, or blocked until a sync', async (t) => {
  const s = await studio(t); await s.book('news:a:v1', iso(5 * HOUR)); s.f.is.hang = 'publishPostNow';
  assert.ok((await s.now('news:a:v1')).ok); assert.equal((await only(s)).status, 'posted'); assert.equal(s.f.posts.length, 1);
});

test('a post LinkedIn refused, retried by hand in Buffer, never goes out a second time', async (t) => {
  const s = await studio(t); s.f.is.linkedinRefuses = true; await s.now('news:a:v1'); s.f.is.linkedinRefuses = false;
  s.f.is.busy = true; assert.equal((await s.now('news:a:v1')).ok, false); s.f.is.busy = false; assert.equal((await only(s)).status, 'failed');
  Object.assign(s.f.posts[0], { status: 'sent', sentAt: new Date().toISOString() });
  assert.equal((await s.now('news:a:v1')).message, 'Posted on LinkedIn.'); assert.equal(s.f.posts.length, 1); assert.deepEqual([(await only(s)).status, (await only(s)).buffer_post_id], ['posted', 'p1']);
});

test('a sync alone also finds that hand retry, with nothing else open', async (t) => {
  const s = await studio(t); s.f.is.linkedinRefuses = true; await s.now('news:a:v1'); Object.assign(s.f.posts[0], { status: 'sent', sentAt: new Date().toISOString() });
  assert.match((await s.run(['sync'])).message, /1 change/); assert.equal((await only(s)).status, 'posted');
});

test('a post Buffer holds without its picture is replaced, not adopted', async (t) => {
  const s = await studio(t); const when = iso(5 * HOUR); await s.book('news:a:v1', when); s.f.posts[0].assets = []; await s.run(['sync']);
  const b = await only(s); assert.equal(b.status, 'failed'); assert.match(b.li_result, /without its picture/);
  assert.ok((await s.book('news:a:v1', when)).ok); assert.deepEqual(s.f.posts.map((p) => p.assets.length), [1]);
});

test('a text-only post that cannot be taken back stays locked, and Send leaves it alone', async (t) => {
  const s = await studio(t); s.f.is.noPicture = true; s.f.is.busyOn = 'deletePost';
  const r = await s.book('news:a:v1', iso(5 * HOUR)); assert.match(r.error, /may be booked/); const b = await only(s); assert.deepEqual([b.status, b.buffer_post_id], ['pending', 'p1']);
  s.f.is = {}; await s.run(['send']); assert.equal(s.f.posts.length, 1); await s.run(['sync']); assert.ok((await s.book('news:a:v1', iso(5 * HOUR))).ok); assert.deepEqual(s.f.posts.map((p) => p.assets.length), [1]);
});

test('a waiting post is checked again when it is sent, and its path stays private', async (t) => {
  const s = await studio(t); s.f.is.full = true; await s.book('news:a:v1', iso(5 * HOUR)); await s.book('news:b:v1', iso(6 * HOUR)); s.f.is = {}; const uploads = s.f.uploads.length;
  await writeFile(s.picture, PNG.subarray(0, 10)); await s.run(['send']); assert.equal(s.f.uploads.length, uploads);
  await rm(s.picture); await s.setCalendar((await s.calendar()).map((b) => ({ ...b, status: 'waiting' }))); const r = await s.run(['send']); assert.equal(r.ok, false);
  for (const b of await s.calendar()) { assert.equal(b.status, 'failed'); assert.match(b.li_result, /^Not sent: file is missing/); assert.ok(!b.li_result.includes('/')); } assert.equal(s.f.posts.length, 0);
});

test('one rewrite without approval does not hold up the others', async (t) => {
  const s = await studio(t, []); const runs = join(s.dir, 'db', 'social', 'runs'); await mkdir(runs, { recursive: true }); await writeFile(join(runs, 'r1.json'), JSON.stringify({ run_id: 'r1', asset_id: 'news:a:v1' }));
  await s.setCalendar([row('news:a:v1', iso(5 * HOUR), 'waiting', { media_path: s.picture, source_run: 'r1' }), row('news:b:v1', iso(6 * HOUR), 'waiting', { media_path: s.picture })]);
  const r = await s.run(['send']); assert.ok(r.ok, r.log); assert.match(r.message, /1 post held back/); assert.deepEqual((await s.calendar()).map((b) => b.status), ['waiting', 'scheduled']); assert.deepEqual(s.f.posts.map((p) => p.text), ['old news:b:v1']);
});

test('a lost answer and a post with other words: locked, never adopted, never offered again', async (t) => {
  const old = new Date(Date.now() - 6 * 60e3).toISOString(); const when = iso(5 * HOUR); const s = await studio(t, [row('news:a:v1', when, 'pending', { attempted_at: old })]);
  s.f.posts.push({ id: 'hand', status: 'scheduled', text: 'By hand', dueAt: when, createdAt: new Date(Date.now() - 5.5 * 60e3).toISOString(), assets: [{ type: 'image' }] }); await s.run(['sync']);
  const b = await only(s); assert.deepEqual([b.status, b.buffer_post_id, b.caption], ['pending', undefined, 'old news:a:v1']); assert.equal((await s.book('news:a:v1', iso(9 * HOUR))).ok, false);
});

test('two lost answers never claim the same post, and an old post with the same words is not ours', async (t) => {
  const old = new Date(Date.now() - 6 * 60e3).toISOString(); const same = { caption: 'Same', attempted_at: old }; const s = await studio(t, [row('news:a:v1', iso(5 * HOUR), 'pending', same), row('news:b:v1', iso(6 * HOUR), 'pending', same)]);
  const post = (id, age) => ({ id, status: 'scheduled', text: 'Same', dueAt: iso(5 * HOUR), createdAt: new Date(Date.now() - age * 60e3).toISOString(), assets: [{ type: 'image' }] });
  s.f.posts.push(post('ancient', 12), post('new', 5.5)); await s.run(['sync']);
  assert.deepEqual((await s.calendar()).map((b) => [b.status, b.buffer_post_id]), [['scheduled', 'new'], ['failed', undefined]]);
});

test('gone from Buffer after its time counts as out and says it is a guess', async (t) => {
  const s = await studio(t, [row('news:a:v1', iso(-HOUR), 'scheduled', { buffer_post_id: 'p9' })]); await s.run(['sync']);
  const b = await only(s); assert.equal(b.status, 'posted'); assert.match(b.li_result, /No longer in Buffer/); assert.equal((await s.now('news:a:v1')).ok, false);
});

test('edit changes text and time in Buffer, keeps the rules, and refuses what LinkedIn holds', async (t) => {
  const nat = iso(50 * HOUR); const when = iso(5 * HOUR); const to = iso(7 * HOUR); const s = await studio(t, [row('news:d:v1', nat)]); await s.book('news:a:v1', when);
  const edit = (p) => s.run(['edit', '--plan', '-'], [p]);
  assert.ok((await edit({ asset_id: 'news:a:v1', slot_iso: when, new_slot_iso: to, caption: 'Better\n\nwords' })).ok); assert.deepEqual([s.f.posts[0].text, s.f.posts[0].dueAt], ['Better\n\nwords', to]);
  assert.ok((await edit({ asset_id: 'news:a:v1', slot_iso: to, caption: 'Better\nwords' })).ok); assert.equal((await s.calendar())[1].caption, 'Better\nwords');
  assert.match((await edit({ asset_id: 'news:a:v1', slot_iso: to, new_slot_iso: nat })).error, /already has that time/); assert.match((await edit({ asset_id: 'news:a:v1', slot_iso: to, caption: 'old news:d:v1' })).error, /already uses/);
  assert.match((await edit({ asset_id: 'news:d:v1', slot_iso: nat, caption: 'x' })).error, /LinkedIn holds/); assert.match((await edit({ asset_id: 'news:a:v1', slot_iso: when })).error, /no longer there/);
});

test('cancel removes it in Buffer, is fine when it is already gone, and is too late once sent', async (t) => {
  const s = await studio(t); const off = (id) => s.run(['unschedule', '--ids', id]);
  await s.book('news:a:v1', iso(5 * HOUR)); assert.ok((await off('news:a:v1')).ok); assert.deepEqual([s.f.posts.length, (await s.calendar()).length], [0, 0]);
  await s.book('news:a:v1', iso(5 * HOUR)); s.f.posts.length = 0; assert.ok((await off('news:a:v1')).ok); assert.equal((await s.calendar()).length, 0);
  await s.book('news:a:v1', iso(5 * HOUR)); Object.assign(s.f.posts[0], { status: 'sent', sentAt: new Date().toISOString() }); assert.match((await off('news:a:v1')).error, /Too late/); assert.equal((await only(s)).status, 'posted'); assert.equal(s.f.posts.length, 1);
});

test('sync copies what Buffer did: sent, moved, refused, drafted, deleted', async (t) => {
  const s = await studio(t); for (const [i, x] of [...'abcde'].entries()) await s.book(`news:${x}:v1`, iso((5 + i) * HOUR));
  const [a, b, c, d] = s.f.posts; Object.assign(a, { status: 'sent', sentAt: '2026-12-28T10:00:00.123Z', externalLink: 'https://l/1' }); Object.assign(b, { dueAt: '2027-02-01T08:00:00.000Z', text: 'Edited there' }); Object.assign(c, { status: 'error', error: { message: 'nope' } }); d.status = 'draft'; s.f.posts.pop();
  await s.setCalendar((await s.calendar()).map((r) => ({ ...r, attempted_at: new Date(Date.now() - 9 * 60e3).toISOString() }))); await s.run(['sync']);
  const by = Object.fromEntries((await s.calendar()).map((r) => [r.asset_id[5], r])); assert.deepEqual(Object.keys(by), ['a', 'b', 'c', 'd']);
  assert.deepEqual([by.a.status, by.a.link, by.a.slot_iso], ['posted', 'https://l/1', '2026-12-28T10:00:00Z']); assert.deepEqual([by.b.status, by.b.slot_local, by.b.caption], ['scheduled', '2027-02-01 09:00 Europe/Warsaw', 'Edited there']);
  assert.match(by.c.li_result, /nope/); assert.match(by.d.li_result, /draft/); assert.equal(by.d.status, 'failed');
});

test('the off switch stops every way out, for the command line too', async (t) => {
  const s = await studio(t); await s.setCalendar([row('news:b:v1', iso(9 * HOUR), 'waiting', { media_path: s.picture }), row('news:c:v1', iso(11 * HOUR), 'scheduled', { buffer_post_id: 'p9' })]); await s.off();
  for (const r of [await s.book('news:a:v1', iso(5 * HOUR)), await s.now('news:a:v1'), await s.now('news:b:v1'), await s.now('news:c:v1'), await s.run(['send']), await s.run(['apply', '--ids', 'news:a:v1']), await s.run(['apply', '--ids', 'news:a:v1', '--override']), await s.run(['edit', '--plan', '-'], [{ asset_id: 'news:b:v1', slot_iso: iso(9 * HOUR), caption: 'x' }])]) assert.match(r.error, /switched off/);
  assert.equal(s.f.calls.length + s.f.uploads.length, 0);
});

test('a rewritten post still needs its approval', async (t) => {
  const s = await studio(t); const runs = join(s.dir, 'db', 'social', 'runs'); await mkdir(runs, { recursive: true }); await writeFile(join(runs, 'r1.json'), JSON.stringify({ run_id: 'r1', asset_id: 'news:a:v1' }));
  const r = await s.book('news:a:v1', iso(5 * HOUR), { source_run: 'r1' }); assert.match(r.error, /not approved/); assert.equal(s.f.uploads.length, 0); assert.equal((await s.calendar()).length, 0);
});

test('the command line: apply picks the next slot, --override keeps the earlier booking, a dry run changes nothing', async (t) => {
  const s = await studio(t); const dry = await s.run(['apply', '--ids', 'news:a:v1,slides:d', '--dry-run']); assert.match(dry.log, /^to schedule: 2$/m); assert.equal((await s.calendar()).length, 0);
  assert.ok((await s.run(['apply', '--ids', 'news:a:v1'])).ok); assert.ok((await s.run(['apply', '--ids', 'news:a:v1', '--override'])).ok);
  assert.deepEqual((await s.calendar()).map((b) => b.status), ['scheduled', 'posted']); assert.equal(s.f.posts.length, 2);
  assert.match((await s.run(['apply', '--ids', 'quote:001'])).error, /No managed slot pool/);
});

test('Buffer elsewhere than on this machine is refused as a stand-in', async (t) => {
  const s = await studio(t); const r = await s.run(['sync'], null, { BUFFER_TEST_URL: 'https://example.com' }); assert.equal(r.code, 1); assert.match(r.log, /must be http:\/\/localhost/);
});

test('Studio: every route, a double click, and what the pages are told', async (t) => {
  const native = iso(30 * HOUR); const s = await studio(t, [row('news:d:v1', native), row('news:e:v1', iso(-30 * HOUR)), row('news:f:v1', iso(-9 * HOUR), 'failed', { li_result: 'why not' })]); const { call } = await s.serve();
  const d = await call('/api/data'); const find = (data, id) => data.stories.flatMap((x) => x.versions).find((v) => v.asset_id === id); const id = (x) => find(d, x).post_id;
  assert.deepEqual(Object.keys(d).filter((k) => !['status', 'head'].includes(k)), ['tz', 'now', 'limit', 'synced_at', 'stories']); assert.equal(d.stories[0].key, 'news:a'); assert.equal(d.stories[0].versions.length, 2);
  assert.deepEqual(['news:a:v1', 'news:d:v1', 'news:e:v1', 'news:f:v1'].map((x) => { const v = find(d, x); return [v.status, v.provider, v.why]; }), [['ready', '', ''], ['scheduled', 'linkedin', ''], ['posted', 'linkedin', ''], ['failed', '', 'why not']]);
  assert.deepEqual(find(d, 'slides:d').media, ['/queue/x/post-01.png', '/queue/x/post-02.png']); assert.equal((await call(find(d, 'slides:d').media[0])).status, 200);
  const when = iso(5 * HOUR); const post = { post_id: id('news:a:v1'), local: local(when), caption: 'From the page' };
  const both = await Promise.all([call('/api/book', post), call('/api/book', post)]); assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]); assert.equal(s.f.posts.length, 1);
  const v = find(both.find((r) => r.ok).data, 'news:a:v1'); assert.deepEqual([v.status, v.provider, v.slot_iso, v.caption], ['scheduled', 'buffer', when, 'From the page']);
  const to = iso(6 * HOUR); assert.ok((await call('/api/edit', { ...post, slot_iso: when, local: local(to), caption: 'Changed' })).ok); assert.equal(s.f.posts[0].dueAt, to);
  assert.match((await call('/api/book', { ...post, caption: ' ' })).error, /empty/); assert.match((await call('/api/book', { ...post, local: '2027-02-31T09:00' })).error, /not a real time/); assert.equal((await call('/api/book', { ...post, post_id: 'zzz' })).status, 400);
  assert.match((await call('/api/cancel', { post_id: id('news:d:v1'), slot_iso: native })).error, /LinkedIn holds/);
  const c = await call('/api/cancel', { post_id: id('news:a:v1'), slot_iso: to }); assert.equal(c.message, 'Booking cancelled.'); assert.equal(s.f.posts.length, 0);
  const n = { post_id: id('news:b:v1'), caption: 'Now' }; const twice = await Promise.all([call('/api/now', n), call('/api/now', n)]); assert.equal(s.f.posts.length, 1); assert.equal(twice.filter((r) => r.ok).length, 1); assert.equal((await call('/api/now', n)).status, 422); assert.equal(s.f.posts.length, 1);
  assert.match((await call('/api/send', {})).message, /Nothing is waiting/);
  const [sync, during] = await Promise.all([call('/api/sync', {}), call('/api/book', { post_id: id('news:c:v1'), local: local(iso(8 * HOUR)), caption: 'During' })]); assert.match(sync.message, /^Synced/); assert.ok(during.ok, during.error); assert.ok((await call('/api/data')).synced_at);
  assert.equal((await call('/api/send', {}, { Origin: 'http://evil.test' })).status, 403); for (const gone of ['/api/post', '/api/plan', '/api/schedule', '/db/calendar.json', '/quotes/quotes.tsv', '/tools/buffer.mjs']) assert.ok((await call(gone)).status >= 400, gone);
  assert.equal((await call('/api/render', { kind: 'news' })).status, 400);
});

test('Studio: a sync whose scan fails still reads Buffer and says so', async (t) => {
  const s = await studio(t); const { call } = await s.serve({ SCAN_FAILS: '1' }); const r = await call('/api/sync', {}); assert.equal(r.status, 200); assert.match(r.message, /Synced.*could not be read/);
});

test('the daily refill sends the next waiting posts, never the same one twice, and reports one that stays behind', async (t) => {
  const s = await studio(t);
  const refill = () => new Promise((r) => { const p = spawn(process.execPath, [join(s.dir, 'tools', 'refill.mjs')], { env: { ...process.env, BUFFER_TEST_URL: s.f.url } }); let log = ''; for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; }); p.on('close', (code) => r({ code, log })); });
  await s.setCalendar([...'abcdefghijkl'].map((x, i) => row(`news:${x}:v1`, iso((100 + i) * HOUR), 'waiting', { media_path: s.picture })));
  const first = await refill(); assert.equal(first.code, 0, first.log); assert.doesNotMatch(first.log, /needs a look/);
  assert.deepEqual((await s.calendar()).filter((b) => b.status === 'waiting').map((b) => b.asset_id), ['news:k:v1', 'news:l:v1']); assert.equal(s.f.posts.length, 10);
  assert.match((await refill()).log, /still full/); assert.equal(s.f.posts.length, 10);
  Object.assign(s.f.posts[0], { status: 'sent', sentAt: new Date().toISOString() }); await refill(); assert.equal(s.f.posts.length, 11);
  assert.deepEqual((await s.calendar()).filter((b) => b.status === 'waiting').map((b) => b.asset_id), ['news:l:v1']);
  await s.setCalendar((await s.calendar()).map((b) => (b.status === 'waiting' ? { ...b, slot_iso: iso(30 * HOUR) } : b))); assert.match((await refill()).log, /needs a look: 1 due soon/);
});

test('an expired key or no key keeps every waiting post, and a new key sends them', async (t) => {
  const s = await studio(t); const rows = [...'abc'].map((x, i) => row(`news:${x}:v1`, iso((5 + i) * HOUR), 'waiting', { media_path: s.picture })); await s.setCalendar(rows);
  for (const how of [401, 403, 'UNAUTHENTICATED', 'FORBIDDEN']) { s.f.is.locked = how; const r = await s.run(['send']); assert.equal(r.ok, false); assert.match(r.error, /key/); assert.deepEqual((await s.calendar()).map((b) => b.status), ['waiting', 'waiting', 'waiting'], String(how)); }
  s.f.is = {}; assert.ok((await s.run(['send'])).ok); assert.deepEqual((await s.calendar()).map((b) => b.status), ['scheduled', 'scheduled', 'scheduled']); assert.equal(s.f.posts.length, 3);
});

test('a picture Drive will not hand over keeps its place in line, and the others still go', async (t) => {
  const s = await studio(t); const stuck = join(dirname(s.picture), 'stuck.png'); const shut = join(dirname(s.picture), 'shut.png');
  execFileSync('mkfifo', [stuck]); await writeFile(shut, PNG); await chmod(shut, 0);   // a read that never answers, and one that is refused
  await s.setCalendar([row('news:a:v1', iso(5 * HOUR), 'waiting', { media_path: stuck }), row('news:b:v1', iso(6 * HOUR), 'waiting', { media_path: shut }), row('news:c:v1', iso(7 * HOUR), 'waiting', { media_path: s.picture })]);
  const r = await s.run(['send']); assert.ok(r.ok, r.log); const by = await s.calendar();
  assert.deepEqual(by.map((b) => b.status), ['waiting', 'waiting', 'scheduled']); assert.match(by[0].li_result, /Google Drive/); assert.match(by[1].li_result, /cannot be read/); assert.ok(!by[1].li_result.includes('/')); assert.equal(s.f.posts.length, 1);
});

test('one free place is not held shut by a picture that cannot be read', async (t) => {
  const s = await studio(t); const shut = join(dirname(s.picture), 'shut.png'); await writeFile(shut, PNG); await chmod(shut, 0);
  await s.setCalendar([...Array.from({ length: 9 }, (_, i) => row(`x${i}`, iso((20 + i) * HOUR), 'scheduled', { buffer_post_id: `old${i}` })), row('news:a:v1', iso(5 * HOUR), 'waiting', { media_path: shut }), row('news:b:v1', iso(6 * HOUR), 'waiting', { media_path: s.picture }), row('news:c:v1', iso(7 * HOUR), 'waiting', { media_path: s.picture })]);
  await s.run(['send']); assert.deepEqual((await s.calendar()).slice(9).map((b) => b.status), ['waiting', 'scheduled', 'waiting']); assert.equal(s.f.uploads.length, 1);
});

test('five reads that never answer do not freeze a run', { timeout: 20e3 }, async (t) => {
  const s = await studio(t); const stuck = join(dirname(s.picture), 'stuck.png'); execFileSync('mkfifo', [stuck]);
  await s.setCalendar([...'abcdef'].map((x, i) => row(`news:${x}:v1`, iso((5 + i) * HOUR), 'waiting', { media_path: stuck })));
  const r = await s.run(['send']); assert.equal(r.ok, false); assert.ok((await s.calendar()).every((b) => b.status === 'waiting')); await assert.rejects(readlink(s.lock));
});

test('killed while uploading: the post waits again, once its try is five minutes old', async (t) => {
  const s = await studio(t); const old = { attempted_at: new Date(Date.now() - 6 * 60e3).toISOString(), media_path: s.picture };
  await s.setCalendar([row('news:a:v1', iso(5 * HOUR), 'pending', { ...old, li_result: 'Uploading.' }), row('news:b:v1', iso(-HOUR), 'pending', old), row('news:c:v1', iso(HOUR), 'pending', { ...old, post_now: true })]);
  await s.run(['sync']); assert.deepEqual((await s.calendar()).map((b) => b.status), ['waiting', 'failed', 'failed']);
  assert.ok((await s.run(['send'])).ok); assert.equal(s.f.posts.length, 1); assert.equal((await s.calendar())[0].status, 'scheduled');
});

test('Studio: an unreadable picture does not stop the server, and a scan that hangs does not hold up Buffer', async (t) => {
  const s = await studio(t); await writeFile(join(dirname(s.picture), 'shut.png'), PNG); await chmod(join(dirname(s.picture), 'shut.png'), 0); const { url, call } = await s.serve({ SCAN_HANGS: '1' });
  await fetch(`${url}/queue/x/shut.png`).then((r) => r.arrayBuffer()).catch(() => {}); assert.equal((await call('/api/data')).status, 200);
  const r = await call('/api/sync', {}); assert.equal(r.status, 200); assert.match(r.message, /Synced.*could not be read/);
});

test('Buffer refusing everything costs three posts, not the whole queue', async (t) => {
  const s = await studio(t); s.f.is.refuse = true; await s.setCalendar(Array.from({ length: 14 }, (_, i) => row(`x${i}`, iso((5 + i) * HOUR), 'waiting', { media_path: s.picture })));
  await s.run(['send']); const n = (await s.calendar()).filter((b) => b.status === 'failed').length; assert.equal(n, 3);
});

test('a lost create that did reach Buffer is never sent again, even with a wrong clock and changed words', async (t) => {
  for (const [ahead, text] of [[11, 'old news:a:v1'], [3, 'Changed'], [-6, 'Changed']]) {
    const s = await studio(t); const when = iso(5 * HOUR); const tried = Date.now() - 6 * 60e3;
    await s.setCalendar([row('news:a:v1', when, 'pending', { media_path: s.picture, attempted_at: new Date(tried).toISOString(), li_result: 'Sent to Buffer, no answer yet.' })]);
    s.f.posts.push({ id: 'ours', status: 'scheduled', text, dueAt: when, createdAt: new Date(tried - ahead * 60e3).toISOString(), assets: [{ type: 'image' }] });
    await s.run(['sync']); await s.run(['send']); assert.equal(s.f.posts.length, 1, `${ahead} min, ${text}`);
  }
});

test('a waiting post moved to an earlier time goes to Buffer when it has a place', async (t) => {
  const s = await studio(t); const when = iso(90 * HOUR); const to = iso(HOUR); await s.setCalendar([row('news:a:v1', when, 'waiting', { media_path: s.picture })]);
  const r = await s.run(['edit', '--plan', '-'], [{ asset_id: 'news:a:v1', slot_iso: when, new_slot_iso: to }]); assert.ok(r.ok, r.log); assert.deepEqual([(await only(s)).status, s.f.posts[0].dueAt], ['scheduled', to]);
});

test('a plan whose local time disagrees with its real time shows the real one', async (t) => {
  const s = await studio(t); const r = await s.book('news:a:v1', '2027-04-01T08:00:00Z', { slot_local: '2027-04-01 09:00' }); assert.ok(r.ok, r.log); assert.equal((await only(s)).slot_local, '2027-04-01 10:00 Europe/Warsaw');
});

test('a refill that cannot read the calendar says so and sends nothing', async (t) => {
  const s = await studio(t); await writeFile(join(s.dir, 'db', 'calendar.json'), '[{'); const p = spawn(process.execPath, [join(s.dir, 'tools', 'refill.mjs')], { env: { ...process.env, BUFFER_TEST_URL: s.f.url } }); let log = ''; for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  assert.equal(await new Promise((r) => { p.on('close', r); }), 1); assert.match(log, /needs a look: the daily refill could not run/); assert.equal(s.f.calls.length, 0);
});
