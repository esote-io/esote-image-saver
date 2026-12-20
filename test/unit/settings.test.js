import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, encoderQuality, loadSettings, normalizeSettings, saveSettings } from '../../extension/src/lib/settings.js';

describe('normalizeSettings', () => {
  it('returns defaults for missing or broken data', () => {
    for (const raw of [undefined, null, 5, 'x', {}, []]) expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });
  it('clamps and rounds quality', () => {
    expect(normalizeSettings({ jpgQuality: 10, webpQuality: 250 })).toMatchObject({ jpgQuality: 50, webpQuality: 100 });
    expect(normalizeSettings({ jpgQuality: 77.6 }).jpgQuality).toBe(78);
    expect(normalizeSettings({ jpgQuality: '80' }).jpgQuality).toBe(80);
    expect(normalizeSettings({ jpgQuality: NaN, webpQuality: Infinity }).jpgQuality).toBe(DEFAULT_SETTINGS.jpgQuality);
    expect(normalizeSettings({ webpQuality: Infinity }).webpQuality).toBe(DEFAULT_SETTINGS.webpQuality);
    expect(normalizeSettings({ jpgQuality: '' }).jpgQuality).toBe(DEFAULT_SETTINGS.jpgQuality);
  });
  it('only accepts real booleans for askWhereToSave', () => {
    expect(normalizeSettings({ askWhereToSave: true }).askWhereToSave).toBe(true);
    expect(normalizeSettings({ askWhereToSave: 'true' }).askWhereToSave).toBe(false);
  });
  it('drops unknown keys', () => {
    expect(Object.keys(normalizeSettings({ evil: 1 }))).toEqual(Object.keys(DEFAULT_SETTINGS));
  });
});

describe('encoderQuality', () => {
  it('maps percentages to 0–1 and leaves PNG lossless', () => {
    const s = { jpgQuality: 80, webpQuality: 60, askWhereToSave: false };
    expect(encoderQuality(s, 'jpg')).toBe(0.8);
    expect(encoderQuality(s, 'webp')).toBe(0.6);
    expect(encoderQuality(s, 'png')).toBeUndefined();
  });
});

describe('load/save with chrome.storage.sync', () => {
  /** @type {Record<string, unknown>} */
  let store;
  beforeEach(() => {
    store = {};
    globalThis.chrome = /** @type {any} */ ({
      storage: {
        sync: {
          get: async (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
          set: async (obj) => Object.assign(store, obj),
        },
      },
    });
  });
  it('loads defaults when nothing is stored', async () => {
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
  it('saves a partial change and keeps the rest', async () => {
    await saveSettings({ jpgQuality: 70 });
    await saveSettings({ askWhereToSave: true });
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, jpgQuality: 70, askWhereToSave: true });
  });
  it('never stores invalid values', async () => {
    await saveSettings(/** @type {any} */ ({ webpQuality: 5000 }));
    expect(store.webpQuality).toBe(100);
  });
});
