import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, validateConfig, ROOT } from './config.mjs';
import { reservedStatus } from './reserved.mjs';
import { RunRecord } from './records.mjs';
import { bannedWords, checkRewrite, rewrite } from './rewrite.mjs';
import { createTextInput, withTextInput } from './text-input.mjs';
import { browserEnv, profileDir, runWithPlaywright } from './browser.mjs';
import { evaluate, screenshot, waitFor } from '../../tools/linkedin-core.mjs';

const cfg = await loadConfig();
const spec = await readFile(join(ROOT, cfg.rewrite.specPath), 'utf8');
const POST = '💠 Coca-Cola scored 5.9 stars in 2026.\n\n⚡ Trucks did it.\n\n#PietroWorks';
const GOOD = '💠 In 2026 Coca-Cola got 5.9 stars.\n\n⚡ Credit the trucks.\n\n#PietroWorks';
const tmp = () => mkdtemp(join(tmpdir(), 'social-'));

/** Fake OpenAI client: queued rewrites, and a verdict for each fact check. */
function fake(texts, verdicts = []) {
  const calls = [];
  return { calls, responses: { create: async (req) => { calls.push(req); return { id: `r${calls.length}`, model: 'fake', output_text: req.text ? JSON.stringify(verdicts.shift() || { faithful: true, problems: [] }) : texts.shift() }; } } };
}

test('config refuses unknown keys', () => {
  assert.throws(() => validateConfig({ ...cfg, extra: 1 }), /unknown \[extra\]/);
  assert.throws(() => validateConfig({ ...cfg, browser: { ...cfg.browser, typo: 1 } }), /typo/);
});

test('reserved modules are skipped, and enabling one stops the run', () => {
  assert.match(reservedStatus(cfg.reserved, 'M05_interaction'), /^skipped/);
  assert.throws(() => reservedStatus({ M04_browser_configuration: { enabled: true } }, 'M04_browser_configuration'), /no implementation/);
});

test('ban list is read from HUMANIZE.md', () => {
  const w = bannedWords(spec);
  assert.ok(w.includes('delve') && w.includes('robust') && w.includes('needless to say'));
  assert.ok(!w.some((x) => x.startsWith('landscape')));
});

test('checks catch lost and invented substance', () => {
  assert.deepEqual(checkRewrite(POST, GOOD, spec), []);
  const bad = checkRewrite(POST, '💠 A robust 6.1 stars — wow 🎉 @coke', spec).join('|');
  for (const m of ['dash', 'dropped figure 5.9', 'dropped figure 2026', 'added figure 6.1', 'dropped hashtag', 'marker ⚡', 'added emoji', '@ mention', 'robust']) assert.match(bad, new RegExp(m));
});

test('sends the full spec, retries with the problems, then stops', async () => {
  const c = fake(['💠 Nothing here.', GOOD]);
  const r = await rewrite(POST, cfg.rewrite, { client: c });
  assert.equal(r.text, GOOD); assert.equal(c.calls[0].instructions, spec); assert.match(c.calls[1].input, /dropped figure/);
  await assert.rejects(rewrite(POST, cfg.rewrite, { client: fake(['x', 'x', 'x']) }), /rejected after 3/);
});

test('a failed fact check blocks the rewrite', async () => {
  const no = { faithful: false, problems: ['certainty raised'] };
  await assert.rejects(rewrite(POST, cfg.rewrite, { client: fake([GOOD, GOOD, GOOD], [no, no, no]) }), /certainty raised/);
});

test('records keep both texts, step status, and detect edits', async () => {
  const base = await tmp();
  const r = await RunRecord.create('news:x', { base });
  await r.putText('01-claude', POST); await r.putText('02-openai', GOOD);
  await assert.rejects(r.putText('01-claude', 'other'), /EEXIST/);
  await assert.rejects(r.step('boom', async () => { throw new Error('nope'); }), /nope/);
  const again = await RunRecord.open(r.data.run_id, { base });
  assert.equal(again.data.steps[0].status, 'failed'); assert.equal(await again.getText('01-claude'), POST);
  await writeFile(again.textPath('02-openai'), 'edited');
  await assert.rejects(again.getText('02-openai'), /edited after/);
});

test('text input: text and keys go to the adapter, the rest does not, bad adapters stop the run', async () => {
  const sent = []; const got = [];
  const mock = { insertText: async (t) => { got.push(t); }, keyDown: async (k) => { got.push(`${k} down`); }, keyUp: async (k) => { got.push(`${k} up`); } };
  const page = withTextInput(async (m) => { sent.push(m); return { ok: 1 }; }, createTextInput({ adapter: 'x' }, null, { x: () => mock }));
  await page('Input.insertText', { text: 'a 💠' });
  for (const type of ['keyDown', 'rawKeyDown', 'keyUp']) await page('Input.dispatchKeyEvent', { type, key: 'Enter' });
  assert.deepEqual(await page('Runtime.evaluate'), { ok: 1 });
  assert.deepEqual(got, ['a 💠', 'Enter down', 'Enter down', 'Enter up']); assert.deepEqual(sent, ['Runtime.evaluate']);
  assert.throws(() => createTextInput({ adapter: 'toString' }, null), /unknown textInput adapter/);
  assert.throws(() => createTextInput({ adapter: 'x' }, null, { x: () => ({ insertText() {} }) }), /has no keyDown/);
  const broken = withTextInput(async () => ({}), { ...mock, insertText: async () => { throw new Error('refused'); } });
  await assert.rejects(broken('Input.insertText', { text: 'a' }), /refused/);
});

test('credentials and profile stay out of reach', () => {
  assert.deepEqual(browserEnv({ OPENAI_API_KEY: 'x', GH_TOKEN: 'x', PATH: '/bin' }), { PATH: '/bin' });
  assert.throws(() => profileDir({ ...cfg.browser, profileRoot: join(ROOT, 'db') }), /out of the repo/);
  assert.throws(() => profileDir({ ...cfg.browser, profile: '../x' }), /bad browser profile/);
});

test('Chromium: profile persists, foreign cookies go, permissions and the linkedin-core helpers work', { timeout: 40000 }, async () => {
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>t</title><input type=file><p>hello</p><div contenteditable role=textbox></div>'); });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const dir = await tmp();
  const config = { ...cfg.browser, profileRoot: dir, profile: 't', permissions: { [url.slice(0, -1)]: ['geolocation'] }, cookies: { keepDomains: ['127.0.0.1'] }, network: { proxy: null, offline: false, blockedHosts: ['blocked.test'] } };
  const run = (fn) => runWithPlaywright({ headless: true }, fn, { config, startUrl: url });
  const expires = Math.floor(Date.now() / 1000) + 3600;
  try {
    await run(async ({ page, client, context }) => {
      await waitFor(page, "document.body.innerText.includes('hello')", 5000, 'hello');
      assert.equal(await evaluate(page, "navigator.permissions.query({name:'geolocation'}).then(p=>p.state)", true), 'granted');
      const input = await page('Runtime.evaluate', { expression: "document.querySelector('input')" });
      await page('DOM.setFileInputFiles', { objectId: input.result.objectId, files: [join(ROOT, 'package.json')] });
      assert.equal(await evaluate(page, "document.querySelector('input').files[0].name"), 'package.json');
      const loaded = client.once('Page.loadEventFired'); await page('Page.navigate', { url }); await loaded;
      assert.ok(await screenshot(page, dir, 'x'));
      assert.equal(await evaluate(page, "fetch('http://blocked.test/').then(()=>'open',()=>'blocked')", true), 'blocked');
      // the line-and-Enter sequence of setComposerCaption, plus the other keys the publisher sends
      const caption = Array.from({ length: 5 }, () => `${POST}\n\n⚙️ “Kraków” isn't 1.70 / 1.68 & <b>`).join('\n');
      const key = async (k, down) => { for (const type of [down, 'keyUp']) await page('Input.dispatchKeyEvent', { type, key: k, code: k }); };
      await evaluate(page, "document.querySelector('[role=textbox]').focus()");
      for (const [i, line] of caption.split('\n').entries()) { if (i) await key('Enter', 'keyDown'); if (line) await page('Input.insertText', { text: line }); }
      const lines = await evaluate(page, "(()=>{const e=document.querySelector('[role=textbox]'); return [e.firstChild.textContent, ...[...e.children].map(c=>c.textContent)]})()");
      assert.deepEqual(lines.map((l) => l.replace(/\u00a0/g, ' ')), caption.split('\n'));
      for (let i = 0; i < 5; i += 1) { await key('Escape', 'rawKeyDown'); await key('Delete', 'keyDown'); await key('Tab', 'rawKeyDown'); }
      await evaluate(page, "localStorage.setItem('k','v')");
      await context.addCookies([{ name: 'mine', value: '1', url, expires }, { name: 'foreign', value: '1', domain: 'example.com', path: '/', expires }]);
    });
    await run(async ({ page, context }) => {
      assert.equal(await evaluate(page, "localStorage.getItem('k')"), 'v');
      assert.deepEqual((await context.cookies()).map((c) => c.name), ['mine']);
    });
  } finally { srv.close(); }
});
