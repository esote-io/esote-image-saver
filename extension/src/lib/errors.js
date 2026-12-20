// Error codes shown to the person. Each maps to a title and help text in _locales.

export const ERROR_CODES = Object.freeze([
  'permission_needed',
  'unsupported_url',
  'fetch_failed',
  'not_image',
  'too_large',
  'decode_failed',
  'encode_failed',
  'download_failed',
]);

/** @typedef {typeof ERROR_CODES[number]} ErrorCode */

/**
 * @param {unknown} code
 * @returns {code is ErrorCode}
 */
export function isErrorCode(code) {
  return typeof code === 'string' && ERROR_CODES.includes(/** @type {any} */ (code));
}

/** Codes for which saving the original, unconverted file may still work. */
export const OFFER_ORIGINAL = Object.freeze(['fetch_failed', 'not_image', 'decode_failed', 'encode_failed', 'too_large']);

export class ConvertError extends Error {
  /**
   * @param {ErrorCode} code
   * @param {string} [detail] technical detail, never shown as the main message
   */
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
    this.detail = detail ?? '';
  }
}
