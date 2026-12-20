import { describe, expect, it } from 'vitest';
import { ConvertError, ERROR_CODES, OFFER_ORIGINAL, isErrorCode } from '../../extension/src/lib/errors.js';

describe('errors', () => {
  it('recognises known codes only', () => {
    for (const c of ERROR_CODES) expect(isErrorCode(c)).toBe(true);
    expect(isErrorCode('nope')).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
  });
  it('only offers "save original" for real error codes', () => {
    for (const c of OFFER_ORIGINAL) expect(ERROR_CODES).toContain(c);
  });
  it('ConvertError keeps code and detail', () => {
    const e = new ConvertError('fetch_failed', 'HTTP 403');
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('fetch_failed');
    expect(e.detail).toBe('HTTP 403');
    expect(new ConvertError('not_image').message).toBe('not_image');
  });
});
