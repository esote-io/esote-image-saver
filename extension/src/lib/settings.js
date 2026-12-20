// User settings, kept in chrome.storage.sync. Nothing else is stored.

/**
 * @typedef {{jpgQuality: number, webpQuality: number, askWhereToSave: boolean}} Settings
 */

/** @type {Readonly<Settings>} */
export const DEFAULT_SETTINGS = Object.freeze({
  jpgQuality: 92,
  webpQuality: 90,
  askWhereToSave: false,
});

export const MIN_QUALITY = 50;
export const MAX_QUALITY = 100;

/**
 * @param {unknown} value
 * @param {number} fallback
 */
function quality(value, fallback) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(MAX_QUALITY, Math.max(MIN_QUALITY, Math.round(n)));
}

/**
 * Accepts anything (stored data may be old or edited) and returns valid settings.
 * @param {unknown} raw
 * @returns {Settings}
 */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  return {
    jpgQuality: quality(r.jpgQuality, DEFAULT_SETTINGS.jpgQuality),
    webpQuality: quality(r.webpQuality, DEFAULT_SETTINGS.webpQuality),
    askWhereToSave: typeof r.askWhereToSave === 'boolean' ? r.askWhereToSave : DEFAULT_SETTINGS.askWhereToSave,
  };
}

/**
 * Encoder quality between 0 and 1 for a format, or undefined for PNG (lossless).
 * @param {Settings} settings
 * @param {import('./formats.js').FormatId} format
 * @returns {number | undefined}
 */
export function encoderQuality(settings, format) {
  if (format === 'jpg') return settings.jpgQuality / 100;
  if (format === 'webp') return settings.webpQuality / 100;
  return undefined;
}

/** @returns {Promise<Settings>} */
export async function loadSettings() {
  const raw = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
  return normalizeSettings(raw);
}

/** @param {Partial<Settings>} partial */
export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = normalizeSettings({ ...current, ...partial });
  await chrome.storage.sync.set(next);
  return next;
}
