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
  'private_network',
]);

/** @typedef {typeof ERROR_CODES[number]} ErrorCode */

/**
 * @param {unknown} code
 * @returns {code is ErrorCode}
 */
export function isErrorCode(code) {
  return typeof code === 'string' && ERROR_CODES.includes(/** @type {any} */ (code));
}

/** Codes for which saving the original, unconverted file may still help. */
export const OFFER_ORIGINAL = Object.freeze(['fetch_failed', 'decode_failed', 'encode_failed', 'too_large', 'permission_needed']);

export class ConvertError extends Error {
  /**
   * @param {ErrorCode} code
   * @param {string} [detail] fixed technical detail such as "HTTP 403"; never server text
   * @param {string} [sourceType] the image type, when it was recognised
   */
  constructor(code, detail, sourceType) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
    this.detail = detail ?? '';
    this.sourceType = sourceType ?? '';
  }
}
