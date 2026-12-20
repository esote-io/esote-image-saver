// Fills text from _locales. Elements use data-i18n="key"; text is set with textContent only.

/**
 * @param {string} key
 * @param {string | string[]} [subs]
 */
export function t(key, subs) {
  return chrome.i18n.getMessage(key, subs) || key;
}

/** @param {ParentNode} [root] */
export function localize(root = document) {
  document.documentElement.lang = chrome.i18n.getUILanguage().split('-')[0] || 'en';
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(/** @type {string} */ (el.getAttribute('data-i18n')));
  }
}
