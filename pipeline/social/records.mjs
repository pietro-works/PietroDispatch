/**
 * M07. Text and bookkeeping live apart:
 *   db/social/drafts/<run>/01-claude.txt, 02-openai.txt   the two texts, write-once
 *   db/social/runs/<run>.json                             models, timestamps, step status, hashes
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { writeJsonAtomic } from '../../tools/atomic-json.mjs';
import { ROOT } from './config.mjs';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

export class RunRecord {
  constructor(data, base) { this.data = data; this.base = base; }

  static async create(assetId, { base = join(ROOT, 'db', 'social') } = {}) {
    const id = `${now().replace(/[-:]/g, '').replace('.', '')}-${assetId.replace(/[^a-z0-9]+/gi, '-')}`;
    const r = new RunRecord({ run_id: id, asset_id: assetId, status: 'running', created_at: now(), models: {}, texts: {}, steps: [] }, base);
    await mkdir(join(base, 'drafts', id), { recursive: true });
    await mkdir(join(base, 'runs'), { recursive: true });
    await r.save();
    return r;
  }

  static async open(id, { base = join(ROOT, 'db', 'social') } = {}) {
    if (!/^[\w-]+$/.test(id)) throw new Error(`bad run id: ${id}`);
    return new RunRecord(JSON.parse(await readFile(join(base, 'runs', `${id}.json`), 'utf8')), base);
  }

  save() { this.data.updated_at = now(); return writeJsonAtomic(join(this.base, 'runs', `${this.data.run_id}.json`), this.data); }
  textPath(name) { return join(this.base, 'drafts', this.data.run_id, `${name}.txt`); }

  async putText(name, text) {
    await writeFile(this.textPath(name), text, { flag: 'wx' });
    this.data.texts[name] = { sha256: sha256(text), chars: text.length };
    await this.save();
  }

  /** Reads a stored text and proves it is still the one this run recorded. */
  async getText(name) {
    const text = await readFile(this.textPath(name), 'utf8');
    if (sha256(text) !== this.data.texts[name]?.sha256) throw new Error(`${name}.txt was edited after the run recorded it; start a new run`);
    return text;
  }

  /** Runs one step and records start, finish, status and error. */
  async step(name, fn) {
    const s = { name, status: 'running', started_at: now() };
    this.data.steps.push(s); await this.save();
    try {
      const out = await fn(s);
      if (s.status === 'running') s.status = 'ok';
      return out;
    } catch (e) {
      s.status = 'failed'; s.error = String(e.message || e).slice(0, 500); this.data.status = 'failed';
      throw e;
    } finally { s.finished_at = now(); await this.save(); }
  }

  finish(status) { this.data.status = status; return this.save(); }
}
