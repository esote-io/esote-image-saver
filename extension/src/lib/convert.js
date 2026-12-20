// Fetches an image and re-encodes it as PNG, JPG or WebP, entirely inside the browser.
// Runs in the extension's offscreen document. Nothing is sent anywhere.
// Re-encoding through a canvas also drops hidden metadata such as camera details and GPS location.

import { ConvertError } from './errors.js';

export const MAX_BYTES = 100 * 1024 * 1024; // 100 MB of source data
export const MAX_SIDE = 16384; // Chrome's reliable canvas size limit per side
export const MAX_PIXELS = 16384 * 16384 / 2; // ~134 million pixels, keeps memory use bounded
export const SVG_DEFAULT_SIZE = 1024;

/** @typedef {'png'|'jpeg'|'gif'|'webp'|'bmp'|'ico'|'avif'|'svg'|'tiff'|'unknown'} SniffedType */

/**
 * Identifies an image from its first bytes, because many servers send a wrong Content-Type.
 * @param {Uint8Array} b
 * @returns {SniffedType}
 */
export function sniffImageType(b) {
  const at = (/** @type {number} */ i, /** @type {number[]} */ sig) => sig.every((v, k) => b[i + k] === v);
  const ascii = (/** @type {number} */ i, /** @type {string} */ s) => at(i, Array.from(s, (c) => c.charCodeAt(0)));
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  if (ascii(0, 'BM')) return 'bmp';
  if (at(0, [0, 0, 1, 0]) || at(0, [0, 0, 2, 0])) return 'ico';
  if (ascii(4, 'ftyp') && (ascii(8, 'avif') || ascii(8, 'avis'))) return 'avif';
  if (at(0, [0x49, 0x49, 0x2a, 0]) || at(0, [0x4d, 0x4d, 0, 0x2a])) return 'tiff';
  // SVG: text that contains an <svg element near the start (after an optional XML prolog/comments).
  const head = new TextDecoder('utf-8', { fatal: false }).decode(b.subarray(0, 2048)).replace(/^\uFEFF/, '');
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return 'svg';
  return 'unknown';
}

/**
 * Reads a response body, stopping once it passes MAX_BYTES.
 * @param {Response} response
 * @param {number} [limit]
 * @returns {Promise<Uint8Array>}
 */
export async function readLimited(response, limit = MAX_BYTES) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new ConvertError('too_large', `declared ${declared} bytes`);
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > limit) throw new ConvertError('too_large', `${buf.byteLength} bytes`);
    return buf;
  }
  const reader = response.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new ConvertError('too_large', `over ${limit} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * @param {string} src http(s) or data:image URL
 * @param {{fetch?: typeof fetch}} [deps]
 * @returns {Promise<{bytes: Uint8Array, type: SniffedType}>}
 */
export async function fetchImage(src, deps = {}) {
  const doFetch = deps.fetch ?? fetch;
  /** @type {Response} */
  let response;
  try {
    // credentials: 'include' sends the image site's own cookies, as a normal page load would,
    // so images behind a login the person already has still load. No cookie is read by us.
    response = await doFetch(src, { credentials: 'include', redirect: 'follow', cache: 'force-cache' });
  } catch (e) {
    throw new ConvertError('fetch_failed', e instanceof Error ? e.message : String(e));
  }
  if (!response.ok) throw new ConvertError('fetch_failed', `HTTP ${response.status}`);
  const bytes = await readLimited(response);
  if (bytes.byteLength === 0) throw new ConvertError('not_image', 'empty response');
  const type = sniffImageType(bytes);
  if (type === 'unknown') throw new ConvertError('not_image', response.headers.get('content-type') ?? 'no content-type');
  return { bytes, type };
}

/**
 * @param {number} width
 * @param {number} height
 */
export function checkDimensions(width, height) {
  if (!(width > 0 && height > 0)) throw new ConvertError('decode_failed', `size ${width}x${height}`);
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new ConvertError('too_large', `${width}x${height} pixels`);
  }
}

/**
 * Works out the size to draw an SVG at when it has no width/height of its own.
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @returns {{width: number, height: number}}
 */
export function svgSize(naturalWidth, naturalHeight) {
  if (naturalWidth > 0 && naturalHeight > 0) return { width: naturalWidth, height: naturalHeight };
  if (naturalWidth > 0) return { width: naturalWidth, height: naturalWidth };
  if (naturalHeight > 0) return { width: naturalHeight, height: naturalHeight };
  return { width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE };
}
