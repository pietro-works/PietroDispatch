/**
 * buffer.mjs — the only file that knows Buffer's API. It sends posts to one LinkedIn channel and reads them back.
 *
 *   upload(name, bytes)                             -> media ID, once Buffer has finished processing the file
 *   create({ mediaId, kind, title, text, dueAt })   -> { post } or { full: true }. dueAt is an ISO time, or 'now'
 *   edit(id, { text?, dueAt? })  sendNow(id)        -> the post as Buffer now holds it
 *   get(id)                                         -> the post, or null when Buffer does not have it
 *   list({ since })                                 -> every post of the channel created since then, all pages
 *   remove(id)                                      -> done, also when it was already gone
 *
 * A failed call throws BufferError with a kind the caller must respect:
 *   'refused'  Buffer did not do it. Trying again later is safe.
 *   'wait'     too many calls, no connection, or a key Buffer does not take. Buffer did not do it; stop calling for now.
 *   'later'    this file is not ready. Buffer did not get the post; the others may go on.
 *   'unknown'  no clear answer: it may have happened. Never repeat it before reading the post back.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ORG = '6b09717c0708e6f08bdb9274';
const CHANNEL = '6b31ff1aff36e1dda20c115a';   // LinkedIn, Pietro. The account's other channel is not ours to touch.
export const LIMIT = 10;                      // scheduled posts the plan allows per channel
const POST = 'id status text dueAt sentAt createdAt externalLink error{message} assets{type}';

// A stand-in server for the tests. Only this machine is accepted, and it never receives the real key.
const FAKE = process.env.BUFFER_TEST_URL || '';
if (FAKE && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(FAKE)) throw new Error('BUFFER_TEST_URL must be http://localhost:<port> or http://127.0.0.1:<port>');
const API = FAKE || 'https://api.buffer.com';
const UPLOADS = FAKE ? `${FAKE}/uploads` : 'https://uploads.buffer.com/uploads';
export const SECOND = FAKE ? 20 : 1000;
export const sleep = (seconds) => new Promise((r) => setTimeout(r, seconds * SECOND));

export class BufferError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

const BAD_KEY = 'Buffer does not accept the key. Renew BUFFER_API_KEY in ~/.zshenv.';
let key;
/** The key sits in ~/.zshenv. Read from there too: a double-clicked Studio or run.mjs may not pass it on. */
async function apiKey() {
  if (FAKE) return 'test';
  key ||= process.env.BUFFER_API_KEY || (await readFile(join(homedir(), '.zshenv'), 'utf8').catch(() => '')).match(/^export BUFFER_API_KEY=(.+)$/m)?.[1].replace(/['"\\]/g, '').trim();
  if (!key) throw new BufferError('wait', 'The Buffer key is missing: BUFFER_API_KEY is not in ~/.zshenv.');
  return key;
}

/** One request. The body is read under the same time limit as the headers. */
async function http(url, headers, body, seconds) {
  const Authorization = `Bearer ${await apiKey()}`;
  let res; let data;
  try {
    res = await fetch(url, { method: 'POST', headers: { Authorization, 'User-Agent': 'pietro-dispatch', ...headers }, body, signal: AbortSignal.timeout(seconds * SECOND) });
    data = await res.json().catch(() => null);
  } catch (e) {
    const code = e.cause?.code;
    if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].includes(code)) throw new BufferError('wait', 'Buffer could not be reached.');
    throw new BufferError('unknown', 'Buffer did not answer.');
  }
  if (res.status === 429) throw new BufferError('wait', `Buffer allows no more calls for now${res.headers.get('retry-after') ? `, try again in ${Math.ceil(res.headers.get('retry-after') / 60)} min` : ''}.`);
  if (res.status >= 500 || (res.ok && !data)) throw new BufferError('unknown', `Buffer had a problem (HTTP ${res.status}).`);
  if (res.status === 401 || res.status === 403) throw new BufferError('wait', BAD_KEY);
  if (!res.ok) throw new BufferError('refused', `Buffer refused: ${data?.errors?.[0]?.message || data?.message || `HTTP ${res.status}`}`);
  return data;
}

async function gql(query, variables) {
  const { data, errors } = await http(API, { 'Content-Type': 'application/json' }, JSON.stringify({ query, variables }), 30);
  if (!errors?.length) return data;
  const { message = 'no reason given', extensions } = errors[0]; const code = extensions?.code || '';
  if (/RATE_LIMIT|TOO_MANY/.test(code)) throw new BufferError('wait', 'Buffer allows no more calls for now.');
  if (/UNAUTH|FORBIDDEN/.test(code)) throw new BufferError('wait', BAD_KEY);
  const refused = /NOT_FOUND|BAD_USER_INPUT|VALIDATION|PARSE/.test(code);
  throw Object.assign(new BufferError(refused ? 'refused' : 'unknown', `Buffer refused: ${message}`), { code });
}

/** A mutation that answers with a post or a typed error. */
async function act(name, inputType, input) {
  const out = (await gql(`mutation($input:${inputType}!){out:${name}(input:$input){__typename ...on PostActionSuccess{post{${POST}}} ...on MutationError{message}}}`, { input })).out;
  if (out.__typename === 'PostActionSuccess') return { post: out.post };
  if (out.__typename === 'LimitReachedError') return { full: true, message: out.message };
  if (out.__typename === 'UnauthorizedError') throw new BufferError('wait', `Buffer refused: ${out.message}`);   // the account, not this post
  throw new BufferError(/Unexpected|RestProxy/.test(out.__typename) ? 'unknown' : 'refused', `Buffer refused: ${out.message}`);
}

export async function upload(name, body) {
  const b64 = (s) => Buffer.from(s).toString('base64');
  const media = await http(UPLOADS, { 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'Upload-Length': String(body.length), 'Upload-Metadata': `filename ${b64(name)},organizationId ${b64(ORG)}` }, body, 180);
  let status = media.status;
  for (const wait of [5, 10, 20, 40, 60]) {
    if (status !== 'processing') break;
    await sleep(wait);
    const { assets } = await gql('query($input:AssetsInput!){assets(input:$input){edges{node{id status}}}}', { input: { organizationId: ORG, ids: [media.id] } });
    status = assets.edges[0]?.node.status || status;
  }
  if (status === 'processing') throw new BufferError('later', 'Buffer is still working on the file. Try again in a few minutes.');
  if (status !== 'ready') throw new BufferError('refused', 'Buffer could not use the file.');
  return media.id;
}

export function create({ mediaId, kind, title, text, dueAt }) {
  if (!dueAt) throw new Error('create needs a time, or "now"');
  const asset = kind === 'document' ? { document: { id: mediaId, title } } : { image: { id: mediaId } };
  return act('createPost', 'CreatePostInput', { channelId: CHANNEL, text, assets: [asset], schedulingType: 'automatic', needsApproval: false, ...(dueAt === 'now' ? { mode: 'shareNow' } : { mode: 'customScheduled', dueAt }) });
}

const one = async (result) => { const r = await result; if (r.full) throw new BufferError('refused', `Buffer refused: ${r.message}`); return r.post; };
export const edit = (id, { text, dueAt }) => one(act('editPost', 'EditPostInput', { id, ...(text === undefined ? {} : { text }), ...(dueAt ? { dueAt, mode: 'customScheduled' } : {}) }));   // anything left out, media included, stays as it is
export const sendNow = (id) => one(act('publishPostNow', 'PublishPostNowInput', { id }));

export async function get(id) {
  try { return (await gql(`query($input:PostInput!){post(input:$input){${POST}}}`, { input: { id } })).post; }
  catch (e) { if (e.code === 'NOT_FOUND') return null; throw e; }
}

export async function list({ since }) {
  const out = [];
  for (let after = null; ;) {
    const { posts } = await gql(`query($after:String,$input:PostsInput!){posts(first:50,after:$after,input:$input){pageInfo{hasNextPage endCursor} edges{node{${POST}}}}}`, { after, input: { organizationId: ORG, filter: { channelIds: [CHANNEL], createdAt: { start: since } } } });
    out.push(...posts.edges.map((e) => e.node));
    if (!posts.pageInfo.hasNextPage) return out;
    after = posts.pageInfo.endCursor;
  }
}

export async function remove(id) {
  const { out } = await gql('mutation($input:DeletePostInput!){out:deletePost(input:$input){__typename ...on MutationError{message}}}', { input: { id } });
  if (out.__typename !== 'DeletePostSuccess' && await get(id)) throw new BufferError('refused', `Buffer refused: ${out.message}`);
}
