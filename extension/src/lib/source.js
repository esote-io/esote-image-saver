// Decides how an image URL can be read, and which site permission that needs.

/**
 * @typedef {{kind: 'http', origin: string, pattern: string}
 *   | {kind: 'data'}
 *   | {kind: 'unsupported', reason: 'blob' | 'scheme' | 'invalid'}} SourceInfo
 */

/**
 * @param {unknown} src
 * @returns {SourceInfo}
 */
export function classifySource(src) {
  if (typeof src !== 'string' || src.length === 0) return { kind: 'unsupported', reason: 'invalid' };
  if (/^data:image\//i.test(src)) return { kind: 'data' };
  let url;
  try {
    url = new URL(src);
  } catch {
    return { kind: 'unsupported', reason: 'invalid' };
  }
  if (url.protocol === 'blob:') return { kind: 'unsupported', reason: 'blob' };
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'unsupported', reason: 'scheme' };
  if (url.username || url.password) return { kind: 'unsupported', reason: 'invalid' };
  return { kind: 'http', origin: url.origin, pattern: `${url.origin}/*` };
}

/**
 * Turns a granted host pattern such as "https://cdn.example.com/*" into something a person
 * can read. Returns null for patterns this extension never requests one by one.
 * @param {string} pattern
 * @returns {string | null}
 */
export function hostFromPattern(pattern) {
  const m = /^(https?):\/\/([^/*]+)\/\*$/.exec(pattern);
  if (!m) return null;
  return m[1] === 'https' ? m[2] : `${m[2]} (http)`;
}

/** The optional host permissions in the manifest: every http and https site. */
export const ALL_SITES_PATTERNS = Object.freeze(['http://*/*', 'https://*/*']);
