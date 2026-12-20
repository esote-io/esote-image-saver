// Offscreen document: does the conversion, because service workers cannot decode SVG and
// cannot create blob URLs for the downloads API. Only talks to this extension's own service worker.

import { convertImage } from './lib/render.js';
import { ConvertError } from './lib/errors.js';
import { isFormatId } from './lib/formats.js';
import { classifySource } from './lib/source.js';

/** Blob URLs we created, so only those can be revoked. */
const created = new Set();

/**
 * @param {any} msg
 * @returns {Promise<object>}
 */
async function handle(msg) {
  if (msg.type === 'convert') {
    const { src, format, quality } = msg;
    const credentials = msg.credentials === 'include' ? 'include' : 'omit';
    if (!isFormatId(format) || classifySource(src).kind === 'unsupported') {
      return { ok: false, code: 'unsupported_url' };
    }
    const q = typeof quality === 'number' && quality > 0 && quality <= 1 ? quality : undefined;
    try {
      const { blob, width, height, sourceType } = await convertImage(src, format, q, credentials, msg.allowPrivate === true);
      const url = URL.createObjectURL(blob);
      created.add(url);
      return { ok: true, url, size: blob.size, width, height, sourceType };
    } catch (e) {
      if (e instanceof ConvertError) return { ok: false, code: e.code, detail: e.detail, sourceType: e.sourceType };
      return { ok: false, code: 'decode_failed' };
    }
  }
  if (msg.type === 'revoke') {
    if (typeof msg.url === 'string' && created.delete(msg.url)) URL.revokeObjectURL(msg.url);
    return { ok: true, remaining: created.size };
  }
  return { ok: false, code: 'unknown_message' };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Accept messages only from this extension's service worker (no tab, our own id).
  if (!msg || msg.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab) return false;
  handle(msg).then(sendResponse);
  return true;
});
