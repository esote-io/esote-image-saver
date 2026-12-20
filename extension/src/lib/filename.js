// Builds a safe download file name from an image URL.
// Chrome's downloads API rejects names with path separators, "..", leading dots and some
// characters; Windows rejects reserved device names. Bidirectional-control and zero-width
// characters are removed so a name cannot disguise its real extension (e.g. "photo\u202Egpj.exe").

import { FORMATS } from './formats.js';

export const MAX_BASE_LENGTH = 100;
const FALLBACK = 'image';

// Control characters, characters Windows or Chrome reject, and "~" (Chrome refuses it).
const ILLEGAL = /[\u0000-\u001f\u007f-\u009f<>:"/\\|?*~]/g;
// Bidi controls, zero-width characters, BOM, and other invisible format characters.
const INVISIBLE = /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
// Extensions we strip from the source name before adding the new one.
const KNOWN_EXT = /\.(png|jpe?g|jfif|pjpeg|pjp|webp|gif|bmp|ico|cur|svgz?|avif|tiff?|apng|heic|heif|jxl|php|aspx?|jsp|cgi)$/i;

/**
 * Takes the last path segment of an http(s) URL, without query or fragment.
 * @param {string} src
 * @returns {string}
 */
export function baseNameFromUrl(src) {
  let url;
  try {
    url = new URL(src);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments.length ? segments[segments.length - 1] : '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * Cleans a base name (no extension) so every OS and Chrome accept it.
 * @param {string} name
 * @returns {string}
 */
export function sanitizeBaseName(name) {
  let out = String(name).normalize('NFC');
  out = out.replace(INVISIBLE, '');
  out = out.replace(KNOWN_EXT, '');
  out = out.replace(ILLEGAL, '_');
  out = out.replace(/\s+/g, ' ');
  out = out.replace(/\.{2,}/g, '.');
  out = out.replace(/^[\s.]+|[\s.]+$/g, '');
  // Trim by code points, never splitting a surrogate pair.
  const chars = Array.from(out);
  if (chars.length > MAX_BASE_LENGTH) out = chars.slice(0, MAX_BASE_LENGTH).join('').replace(/[\s.]+$/g, '');
  if (WINDOWS_RESERVED.test(out.split('.')[0])) out = '_' + out;
  if (!out || /^_+$/.test(out)) return FALLBACK;
  return out;
}

/**
 * @param {string} src the image URL
 * @param {import('./formats.js').FormatId} format
 * @returns {string} e.g. "sunset.png"
 */
export function buildFilename(src, format) {
  const base = sanitizeBaseName(baseNameFromUrl(src));
  return `${base}.${FORMATS[format].ext}`;
}

/**
 * ASCII-only version of a file name, for systems whose file names cannot hold other
 * characters (Chrome then refuses the download with "Invalid filename").
 * @param {string} filename e.g. "café.png"
 * @returns {string} e.g. "cafe.png"
 */
export function asciiFilename(filename) {
  const dot = filename.lastIndexOf('.');
  const ext = dot > 0 ? filename.slice(dot) : '';
  const base = (dot > 0 ? filename.slice(0, dot) : filename)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]+/g, '_')
    .replace(/_+/g, '_');
  return `${sanitizeBaseName(base)}${ext.replace(/[^\x20-\x7e]/g, '')}`;
}
