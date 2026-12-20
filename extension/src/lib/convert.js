// Fetches an image and re-encodes it as PNG, JPG or WebP, entirely inside the browser.
// Runs in the extension's offscreen document. Nothing is sent anywhere.
// Re-encoding through a canvas also drops hidden metadata such as camera details and GPS location.

import { ConvertError } from './errors.js';

export const MAX_BYTES = 100 * 1024 * 1024; // 100 MB of source data
export const MAX_SIDE = 16384; // Chrome's reliable canvas size limit per side
export const MAX_PIXELS = 50_000_000; // 50 megapixels: about 200 MB per decoded copy, bounded memory use
export const FETCH_TIMEOUT_MS = 30_000;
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
 * Reads width and height from the file header, so oversized images are refused before
 * decoding (a 16 KB file can declare a gigapixel image). Returns null if unknown.
 * @param {Uint8Array} b
 * @param {SniffedType} type
 * @returns {{width: number, height: number} | null}
 */
export function headerSize(b, type) {
  const u16be = (/** @type {number} */ i) => (b[i] << 8) | b[i + 1];
  const u16le = (/** @type {number} */ i) => b[i] | (b[i + 1] << 8);
  const u24le = (/** @type {number} */ i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const u32be = (/** @type {number} */ i) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
  const i32le = (/** @type {number} */ i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
  const ascii = (/** @type {number} */ i, /** @type {number} */ n) => String.fromCharCode(...b.subarray(i, i + n));
  if (type === 'png' && b.length >= 24) return { width: u32be(16), height: u32be(20) };
  if (type === 'gif' && b.length >= 10) return { width: u16le(6), height: u16le(8) };
  if (type === 'bmp' && b.length >= 26) return { width: Math.abs(i32le(18)), height: Math.abs(i32le(22)) };
  if (type === 'webp' && b.length >= 30) {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const [b0, b1, b2, b3] = [b[21], b[22], b[23], b[24]];
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { width: 1 + u24le(24), height: 1 + u24le(27) };
    return null;
  }
  if (type === 'jpeg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: u16be(i + 7), height: u16be(i + 5) };
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  return null;
}

/**
 * True for addresses on the person's own computer or local network.
 * @param {string} hostname as in URL.hostname
 */
export function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '0.0.0.0') return true;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h.replace(/^::ffff:/, ''));
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(':')) return h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || /^::ffff:(7f|a|c0a8|a9fe)/.test(h);
  return false;
}

/**
 * Cookies go with the image request only when the image is on the same site as the page
 * showing it (same scheme and host). That matches what the page's own load would send for
 * first-party images, and stops a page from making an image request carry the person's
 * cookies for some other site.
 * @param {string} src
 * @param {string | undefined} pageUrl
 * @returns {RequestCredentials}
 */
export function credentialsFor(src, pageUrl) {
  try {
    const a = new URL(src);
    const b = new URL(pageUrl ?? '');
    return a.protocol === b.protocol && a.hostname === b.hostname ? 'include' : 'omit';
  } catch {
    return 'omit';
  }
}

/**
 * @param {string} src http(s) or data:image URL
 * @param {{fetch?: typeof fetch, credentials?: RequestCredentials, timeoutMs?: number}} [opts]
 * @returns {Promise<{bytes: Uint8Array, type: SniffedType}>}
 */
export async function fetchImage(src, opts = {}) {
  const doFetch = opts.fetch ?? fetch;
  const credentials = opts.credentials ?? 'omit';
  const signal = AbortSignal.timeout(opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  const attempt = (/** @type {RequestCredentials} */ c) => doFetch(src, { credentials: c, redirect: 'follow', cache: 'default', signal });
  /** @type {Response} */
  let response;
  try {
    try {
      response = await attempt(credentials);
    } catch (e) {
      // A redirect to another site fails CORS when cookies are sent; such CDNs usually
      // allow anonymous requests, so try once more without cookies.
      if (credentials === 'omit' || signal.aborted) throw e;
      response = await attempt('omit');
    }
  } catch (e) {
    throw new ConvertError('fetch_failed', signal.aborted ? 'timeout' : 'network');
  }
  if (!response.ok) throw new ConvertError('fetch_failed', `HTTP ${response.status}`);
  let bytes;
  try {
    bytes = await readLimited(response);
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    throw new ConvertError('fetch_failed', signal.aborted ? 'timeout' : 'network');
  }
  if (bytes.byteLength === 0) throw new ConvertError('not_image');
  const type = sniffImageType(bytes);
  if (type === 'unknown') throw new ConvertError('not_image');
  const size = headerSize(bytes, type);
  if (size) checkDimensions(size.width, size.height, type);
  return { bytes, type };
}

/**
 * @param {number} width
 * @param {number} height
 * @param {SniffedType} [type] known source type, kept on the error
 */
export function checkDimensions(width, height, type) {
  if (!(width > 0 && height > 0)) throw new ConvertError('decode_failed', `size ${width}x${height}`, type);
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new ConvertError('too_large', `${width}x${height} pixels`, type);
  }
}

/**
 * Parses an SVG length attribute in absolute units; percentages and junk give null.
 * @param {string | null | undefined} v
 */
function svgLength(v) {
  if (!v) return null;
  const m = /^\s*([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'px').toLowerCase();
  const px = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 }[unit] ?? 1;
  const out = n * px;
  return out > 0 && Number.isFinite(out) ? out : null;
}

/**
 * The size to draw an SVG at: its own width/height when set; otherwise its viewBox shape with
 * the longer side at SVG_DEFAULT_SIZE; otherwise whatever Chrome reports, or a square.
 * @param {{width?: string | null, height?: string | null, viewBox?: string | null}} attrs
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @returns {{width: number, height: number}}
 */
export function svgIntrinsicSize(attrs, naturalWidth, naturalHeight) {
  const w = svgLength(attrs.width);
  const h = svgLength(attrs.height);
  const vb = (attrs.viewBox ?? '').trim().split(/[\s,]+/).map(Number);
  const ratio = vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb[2] / vb[3] : null;
  const round = (/** @type {number} */ n) => Math.max(1, Math.round(n));
  if (w && h) return { width: round(w), height: round(h) };
  if (w && ratio) return { width: round(w), height: round(w / ratio) };
  if (h && ratio) return { width: round(h * ratio), height: round(h) };
  if (ratio) {
    return ratio >= 1
      ? { width: SVG_DEFAULT_SIZE, height: round(SVG_DEFAULT_SIZE / ratio) }
      : { width: round(SVG_DEFAULT_SIZE * ratio), height: SVG_DEFAULT_SIZE };
  }
  if (w) return { width: round(w), height: round(w) };
  if (h) return { width: round(h), height: round(h) };
  if (naturalWidth > 0 && naturalHeight > 0) return { width: naturalWidth, height: naturalHeight };
  return { width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE };
}
