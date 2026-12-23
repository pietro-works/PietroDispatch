/**
 * Text entry layer between the publishing steps and the browser. The publisher sends text and key
 * presses as CDP Input.insertText and Input.dispatchKeyEvent; browser.mjs hands both to the adapter
 * named in config.textInput. Everything else (clicks, uploads, reads) passes by untouched.
 *
 * Keys go through the library too because Playwright's Chromium on macOS can freeze on the
 * publisher's bare key events (an Enter sent without its text), which left a caption half entered.
 *
 * Adapter contract: (tab) => ({ insertText(text), keyDown(key), keyUp(key) })
 *   - insertText puts exactly `text`, once, into the focused element, and resolves when the browser accepted it
 *   - throws on failure and never retries: a second insert would duplicate text in the post
 * To swap the library, add a factory here and name it in config.json.
 */
import { Keyboard } from 'human-typing';

export const ADAPTERS = {
  // Playwright's keyboard library: whole-line insertText, one plain press per key.
  'playwright-keyboard': (tab) => ({
    insertText: (text) => tab.keyboard.insertText(text),
    keyDown: (key) => tab.keyboard.down(key),
    keyUp: (key) => tab.keyboard.up(key),
  }),

  // human-typing: per-character typing with Fitts's-law delays, jitter, occasional typos.
  // Characters absent from human-typing's keyboardMap (emoji, accented letters, rare symbols
  // like & < >) are inserted via tab.keyboard.insertText instead of kb.type, so kb.type
  // never throws "No keyboardMap data".
  'human-typing': (tab) => {
    const kb = new Keyboard(tab, {
      typoProbability: 0.03,
      fittsConfig: { baseDelay: 50, distanceFactor: 30, noise: 0.1 },
    });
    const isSupported = (ch) => {
      try {
        return typeof kb.isKeyboardInput === 'function' && kb.isKeyboardInput(ch);
      } catch {
        return false;
      }
    };
    return {
      insertText: async (text) => {
        let buffer = '';
        const flush = async () => {
          if (!buffer) return;
          try {
            await kb.type(buffer);
          } catch {
            await tab.keyboard.insertText(buffer);
          }
          buffer = '';
        };
        for (const ch of text) {
          if (isSupported(ch)) {
            buffer += ch;
          } else {
            await flush();
            await tab.keyboard.insertText(ch);
          }
        }
        await flush();
      },
      keyDown: (key) => tab.keyboard.down(key),
      keyUp: (key) => tab.keyboard.up(key),
    };
  },
};

export function createTextInput(cfg, tab, adapters = ADAPTERS) {
  if (!Object.hasOwn(adapters, cfg.adapter)) throw new Error(`unknown textInput adapter "${cfg.adapter}"; available: ${Object.keys(adapters).join(', ')}`);
  const adapter = adapters[cfg.adapter](tab);
  for (const m of ['insertText', 'keyDown', 'keyUp']) if (typeof adapter?.[m] !== 'function') throw new Error(`textInput adapter "${cfg.adapter}" has no ${m}`);
  return adapter;
}

/** Wraps a CDP send function so text and keys go through the adapter. */
export function withTextInput(send, input) {
  return async (method, params = {}) => {
    if (method === 'Input.insertText') await input.insertText(params.text);
    else if (method === 'Input.dispatchKeyEvent') await input[params.type === 'keyUp' ? 'keyUp' : 'keyDown'](params.key);
    else return send(method, params);
    return {};
  };
}
