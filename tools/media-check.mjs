/** media-check.mjs — is this PNG, JPEG or PDF really there and whole? Returns what is wrong, or ''. */
import { open } from 'node:fs/promises';
import { extname } from 'node:path';

const HEAD = { '.png': '\x89PNG', '.jpg': '\xff\xd8', '.jpeg': '\xff\xd8', '.pdf': '%PDF' };

export async function mediaProblem(path) {
  if (!path) return 'no file';
  let fh;
  try { fh = await open(path, 'r'); } catch (e) { return e.code === 'ENOENT' ? `file is missing: ${path}` : `file cannot be read (${e.code}): ${path}`; }
  try {
    const { size } = await fh.stat();
    if (!size) return `file is empty: ${path}`;
    const ext = extname(path).toLowerCase();
    const read = async (pos, len) => { const b = Buffer.alloc(len); await fh.read(b, 0, len, pos); return b.toString('latin1'); };
    if (HEAD[ext] && !(await read(0, 8)).startsWith(HEAD[ext])) return `file is not a real ${ext.slice(1)}: ${path}`;
    // a half-synced file keeps a good head and loses its tail
    if (ext === '.png' && !(await read(Math.max(0, size - 12), 12)).includes('IEND')) return `file is cut off: ${path}`;
    if (ext === '.pdf' && !(await read(Math.max(0, size - 1024), 1024)).includes('%%EOF')) return `file is cut off: ${path}`;
    return '';
  } catch (e) { return `file cannot be read (${e.code || e.message}): ${path}`; }
  finally { await fh.close().catch(() => {}); }
}
