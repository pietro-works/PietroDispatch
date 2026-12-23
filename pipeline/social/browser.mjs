/**
 * M03. Playwright + Chromium with a persistent context. Each profile is its own user-data folder
 * outside the repo, so its cookies and storage are shared with no other browser.
 *
 * runWithPlaywright hands callers the same { page, sessionId, client } trio as linkedin-core's
 * runWithChrome, so the tested scheduling steps run here unchanged.
 */
import { mkdir, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';
import { loadConfig, ROOT } from './config.mjs';
import { createTextInput, withTextInput } from './text-input.mjs';

const SECRET = /key|token|secret|passw|credential/i;
export const browserEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET.test(k)));

export function profileDir(cfg) {
  if (!/^[\w-]+$/.test(cfg.profile)) throw new Error(`bad browser profile name: ${cfg.profile}`);
  const dir = join(resolve(cfg.profileRoot.replace(/^~(?=\/|$)/, homedir())), cfg.profile);
  if (`${dir}${sep}`.startsWith(ROOT + sep) || dir.includes(`${sep}CloudStorage${sep}`)) throw new Error('the browser profile holds a login session: keep it out of the repo and synced folders');
  return dir;
}

const inDomain = (host, d) => { const h = host.replace(/^\./, ''); return h === d || h.endsWith(`.${d}`); };

async function dropForeignCookies(context, keep) {
  const foreign = new Set((await context.cookies()).map((c) => c.domain).filter((h) => !keep.some((d) => inDomain(h, d))));
  for (const domain of foreign) await context.clearCookies({ domain });
}

export async function openContext(cfg, { headless = true } = {}) {
  const dir = profileDir(cfg);
  await mkdir(dir, { recursive: true }); await chmod(dir, 0o700);
  const { proxy, offline, blockedHosts } = cfg.network;
  const context = await chromium.launchPersistentContext(dir, {
    headless, channel: cfg.channel, viewport: cfg.viewport, locale: cfg.locale, offline, env: browserEnv(),
    ...(cfg.timezoneId ? { timezoneId: cfg.timezoneId } : {}), ...(proxy ? { proxy } : {}),
  });
  try {
    context.setDefaultTimeout(cfg.timeoutMs);
    for (const [origin, list] of Object.entries(cfg.permissions)) await context.grantPermissions(list, { origin });
    if (blockedHosts.length) await context.route((u) => blockedHosts.some((d) => inDomain(u.hostname, d)), (r) => r.abort());
    return context;
  } catch (e) { await context.close(); throw e; }
}

export async function closeContext(context, cfg) {
  try { await dropForeignCookies(context, cfg.cookies.keepDomains); } finally { await context.close(); }
}

export async function runWithPlaywright(opts, fn, { config, textInput, startUrl = 'https://www.linkedin.com/feed/' } = {}) {
  const file = await loadConfig();
  const cfg = config || file.browser;
  const context = await openContext(cfg, opts);
  try {
    const tab = context.pages()[0] || await context.newPage();
    const cdp = await context.newCDPSession(tab);
    for (const d of ['Page', 'Runtime', 'DOM']) await cdp.send(`${d}.enable`);
    const page = withTextInput((method, params = {}) => cdp.send(method, params), createTextInput(textInput || file.textInput, tab));
    const client = { call: page, once: (event) => new Promise((res) => { cdp.once(event, (p) => res(p || {})); }) };
    await tab.goto(startUrl, { waitUntil: 'domcontentloaded' });
    return await fn({ page, client, sessionId: undefined, tab, context });
  } finally { await closeContext(context, cfg); }
}
