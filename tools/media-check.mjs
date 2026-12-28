/**
 * media-check.mjs — is this PNG, JPEG or PDF really there and whole?
 *
 *   readMedia(path, ms)        -> its bytes, or throws with a kind: 'refused' (missing or damaged) or 'later' (Drive did not hand it over)
 *   mediaProblem(path)         -> what is wrong in words, or ''
 */
import { execFile } from 'node:child_process';
import { extname } from 'node:path';

const HEAD = { '.png': '\x89PNG', '.jpg': '\xff\xd8', '.jpeg': '\xff\xd8', '.pdf': '%PDF' };
const stop = (kind, message) => { throw Object.assign(new Error(message), { kind }); };

/** Google Drive can take forever over a file that is not on this disk. A read inside this process could never be given up, and four of them freeze every file it touches, so another process reads. */
const ask = (path, ms, tool, ...args) => new Promise((done, no) => {
  const child = execFile(tool, [...args, path], { encoding: 'buffer', maxBuffer: 512 * 2 ** 20 }, (e, out, err) => { clearTimeout(limit); if (e) no(Object.assign(e, { gone: /No such file/.test(err) })); else done(out); });
  const limit = setTimeout(() => { child.kill('SIGKILL'); no({ late: true }); }, ms);   // it may not die inside a Drive read, so do not wait for it
}).catch((e) => (e.gone ? stop('refused', `file is missing: ${path}`) : stop('later', e.late ? 'Google Drive did not hand over the file in time' : `file cannot be read: ${path}`)));

export async function readMedia(path, ms = 60e3) {
  if (!path) stop('refused', 'no file');
  const size = Number(await ask(path, ms, '/usr/bin/stat', '-L', '-f', '%z'));
  const body = await ask(path, ms, '/bin/cat');
  if (!size) stop('refused', `file is empty: ${path}`);
  if (body.length < size) stop('later', `file came back incomplete: ${path}`);
  const ext = extname(path).toLowerCase(); const text = (from, to) => body.subarray(from, to).toString('latin1');
  if (HEAD[ext] && !text(0, 8).startsWith(HEAD[ext])) stop('refused', `file is not a real ${ext.slice(1)}: ${path}`);
  // a half-synced file keeps a good head and loses its tail
  if ((ext === '.png' && !text(-12).includes('IEND')) || (ext === '.pdf' && !text(-1024).includes('%%EOF'))) stop('refused', `file is cut off: ${path}`);
  return body;
}

export const mediaProblem = (path, ms) => readMedia(path, ms).then(() => '', (e) => { if (!e.kind) throw e; return e.message; });
