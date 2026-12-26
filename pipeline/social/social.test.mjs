import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, validateConfig, ROOT } from './config.mjs';
import { RunRecord, sha256 } from './records.mjs';
import { askApproval, assertLiveAllowed } from './safety.mjs';
import { bannedWords, checkRewrite, loadSpec, rewrite } from './rewrite.mjs';

const cfg = await loadConfig();
const spec = await loadSpec(cfg.rewrite);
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
  assert.throws(() => validateConfig({ ...cfg, rewrite: { ...cfg.rewrite, typo: 1 } }), /typo/);
});

test('the additional instructions are part of the spec', () => {
  assert.match(spec, /MASTER HUMANIZATION PROMPT[\s\S]*additional instructions[\s\S]*Take a position that has a cost/);
});

const SYNC = join(ROOT, '..', 'humanize-md', 'sync.sh');
test('the HUMANIZE files match their source repo', { skip: !existsSync(SYNC) && 'source repo not on this machine' }, () => {
  const r = spawnSync(SYNC, ['--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}edit HUMANIZE in the humanize.md repo, then run its sync.sh`);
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

test('safeguard: ships on, and live needs the switch plus a matching human approval', async () => {
  const b = { asset_id: 'news:x', caption: GOOD, slot_iso: 'S', source_run: 'r' };
  const rec = (approval) => async () => ({ data: { asset_id: 'news:x', approval } });
  const yes = { text_sha256: sha256(GOOD), slot_iso: 'S' };
  const go = (allowLive, approval, booking = b) => assertLiveAllowed([booking], { safety: { allowLive }, open: rec(approval) });
  await go(true, yes);
  for (const off of [false, 'true', 1, undefined]) await assert.rejects(go(off, yes), /safeguard on/);
  await assert.rejects(go(true, undefined), /not approved/);
  await assert.rejects(go(true, yes, { ...b, source_run: undefined }), /not approved/);
  await assert.rejects(go(true, yes, { ...b, caption: 'edited' }), /does not match/);
  await assert.rejects(go(true, yes, { ...b, slot_iso: 'T' }), /does not match/);
  await assert.rejects(askApproval({ data: {} }, {}, { text: GOOD }, { stdin: { isTTY: false } }), /needs a person/);
});
