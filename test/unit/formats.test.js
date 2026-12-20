import { describe, expect, it } from 'vitest';
import { FORMATS, FORMAT_IDS, formatFromMenuId, isFormatId, menuIdFor } from '../../extension/src/lib/formats.js';

describe('formats', () => {
  it('offers exactly PNG, JPG and WebP with correct MIME types', () => {
    expect(FORMAT_IDS).toEqual(['png', 'jpg', 'webp']);
    expect(FORMATS.png.mime).toBe('image/png');
    expect(FORMATS.jpg.mime).toBe('image/jpeg');
    expect(FORMATS.webp.mime).toBe('image/webp');
  });
  it('round-trips menu ids', () => {
    for (const f of FORMAT_IDS) expect(formatFromMenuId(menuIdFor(f))).toBe(f);
  });
  it('rejects unknown or malformed menu ids', () => {
    for (const bad of [undefined, null, 3, '', 'png', 'esote-save-as-', 'esote-save-as-gif', 'esote-save-as-toString', 'esote-save-as-__proto__']) {
      expect(formatFromMenuId(bad)).toBeNull();
    }
  });
  it('isFormatId ignores inherited properties', () => {
    expect(isFormatId('constructor')).toBe(false);
    expect(isFormatId('hasOwnProperty')).toBe(false);
    expect(isFormatId('jpg')).toBe(true);
  });
  it('formats are frozen', () => {
    expect(Object.isFrozen(FORMATS)).toBe(true);
    expect(Object.isFrozen(FORMATS.png)).toBe(true);
  });
});
