// Output formats the extension can save to. Chrome's canvas encoder supports exactly these three.

/** @typedef {'png' | 'jpg' | 'webp'} FormatId */

/** @type {Readonly<Record<FormatId, {mime: string, ext: string, label: string, lossy: boolean}>>} */
export const FORMATS = Object.freeze({
  png: Object.freeze({ mime: 'image/png', ext: 'png', label: 'PNG', lossy: false }),
  jpg: Object.freeze({ mime: 'image/jpeg', ext: 'jpg', label: 'JPG', lossy: true }),
  webp: Object.freeze({ mime: 'image/webp', ext: 'webp', label: 'WebP', lossy: true }),
});

/** @type {readonly FormatId[]} */
export const FORMAT_IDS = Object.freeze(/** @type {FormatId[]} */ (['png', 'jpg', 'webp']));

export const MENU_PARENT_ID = 'esote-save-as';
const MENU_PREFIX = 'esote-save-as-';

/** @param {FormatId} format */
export function menuIdFor(format) {
  return MENU_PREFIX + format;
}

/**
 * @param {unknown} menuItemId
 * @returns {FormatId | null}
 */
export function formatFromMenuId(menuItemId) {
  if (typeof menuItemId !== 'string' || !menuItemId.startsWith(MENU_PREFIX)) return null;
  const id = menuItemId.slice(MENU_PREFIX.length);
  return isFormatId(id) ? id : null;
}

/**
 * @param {unknown} value
 * @returns {value is FormatId}
 */
export function isFormatId(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FORMATS, value);
}
