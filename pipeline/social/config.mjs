/** Loads config.json and refuses unknown or missing keys, so a typo never becomes a silent default. */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..', '..');
const SHAPE = {
  rewrite: ['model', 'factCheckModel', 'factCheck', 'specPath', 'maxAttempts', 'maxChars', 'timeoutMs'],
  browser: ['profileRoot', 'profile', 'channel', 'viewport', 'locale', 'timezoneId', 'timeoutMs', 'permissions', 'cookies', 'network'],
  textInput: ['adapter'],
  reserved: ['M04_browser_configuration', 'M05_interaction'],
};

function exactKeys(obj, keys, where) {
  const got = Object.keys(obj || {});
  const unknown = got.filter((k) => !keys.includes(k));
  const missing = keys.filter((k) => !got.includes(k));
  if (unknown.length || missing.length) throw new Error(`config ${where}: unknown [${unknown}] missing [${missing}]`);
}

export function validateConfig(c) {
  exactKeys(c, Object.keys(SHAPE), 'root');
  for (const [k, keys] of Object.entries(SHAPE)) exactKeys(c[k], keys, k);
  exactKeys(c.browser.cookies, ['keepDomains'], 'browser.cookies');
  exactKeys(c.browser.network, ['proxy', 'offline', 'blockedHosts'], 'browser.network');
  return c;
}

export async function loadConfig(path = join(HERE, 'config.json')) {
  return validateConfig(JSON.parse(await readFile(path, 'utf8')));
}
