// Small window that explains a failed save, or asks for access to the image's site.
// Everything shown comes from this page's own address, which only this extension can open.

import { isErrorCode, OFFER_ORIGINAL } from '../src/lib/errors.js';
import { isFormatId } from '../src/lib/formats.js';
import { classifySource } from '../src/lib/source.js';
import { localize, t } from './i18n.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Record<string, [string, string]>} */
const TEXT = {
  permission_needed: ['statusPermissionTitle', 'statusPermissionBody'],
  unsupported_url: ['statusUnsupportedTitle', 'statusUnsupportedBody'],
  fetch_failed: ['statusFetchFailedTitle', 'statusFetchFailedBody'],
  not_image: ['statusNotImageTitle', 'statusNotImageBody'],
  too_large: ['statusTooLargeTitle', 'statusTooLargeBody'],
  decode_failed: ['statusDecodeFailedTitle', 'statusDecodeFailedBody'],
  encode_failed: ['statusEncodeFailedTitle', 'statusEncodeFailedBody'],
  download_failed: ['statusDownloadFailedTitle', 'statusDownloadFailedBody'],
};

/**
 * @param {string} labelKey
 * @param {() => void | Promise<void>} onClick
 * @param {boolean} [primary]
 */
function addButton(labelKey, onClick, primary = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = primary ? 'btn primary' : 'btn';
  b.textContent = t(labelKey);
  b.addEventListener('click', () => void onClick());
  $('actions').append(b);
  return b;
}

/** @param {string} text @param {'ok' | 'bad' | ''} [kind] */
function say(text, kind = '') {
  const live = $('live');
  live.textContent = text;
  live.className = `live ${kind}`;
}

/** @param {object} msg */
function toBackground(msg) {
  return chrome.runtime.sendMessage({ target: 'background', ...msg });
}

function setButtonsDisabled(/** @type {boolean} */ disabled) {
  for (const b of $('actions').querySelectorAll('button')) {
    if (b.dataset.keepEnabled !== '1') /** @type {HTMLButtonElement} */ (b).disabled = disabled;
  }
}

/** @param {any} result */
function finish(result) {
  if (result?.ok) {
    say(t('statusSavedTitle'), 'ok');
    setTimeout(() => window.close(), 900);
  } else {
    // The background shows a new window for a new failure; this one is no longer needed.
    if (result?.code && result.code !== 'permission_needed') window.close();
    setButtonsDisabled(false);
  }
}

function main() {
  localize();
  const params = new URLSearchParams(location.search);
  const code = params.get('code') ?? '';
  const src = params.get('src') ?? '';
  const format = params.get('format') ?? '';
  const detail = params.get('detail') ?? '';
  const [titleKey, bodyKey] = TEXT[isErrorCode(code) ? code : 'decode_failed'];
  $('title').textContent = t(titleKey);
  $('body').textContent = t(bodyKey);
  if (detail) {
    $('detail').textContent = t('statusFetchFailedDetail', [detail.slice(0, 200)]);
    $('detail').hidden = false;
  }

  const source = classifySource(src);
  const http = source.kind === 'http' ? source : null;

  if (code === 'permission_needed' && http && isFormatId(format)) {
    $('site').textContent = t('permissionSiteLine', [new URL(http.origin).host]);
    $('site').hidden = false;
    addButton('allowAndSave', async () => {
      // This click is the user gesture Chrome needs to show its permission prompt.
      const granted = await chrome.permissions.request({ origins: [http.pattern] });
      if (!granted) {
        say(t('statusDeniedBody'), 'bad');
        return;
      }
      setButtonsDisabled(true);
      say(t('statusSaving'));
      finish(await toBackground({ type: 'retry', src, format }));
    }, true);
  } else if (http && OFFER_ORIGINAL.includes(code)) {
    addButton('saveOriginal', async () => {
      setButtonsDisabled(true);
      say(t('statusSaving'));
      finish(await toBackground({ type: 'saveOriginal', src }));
    }, true);
    if (isFormatId(format) && code === 'fetch_failed') {
      addButton('tryAgain', async () => {
        setButtonsDisabled(true);
        say(t('statusSaving'));
        finish(await toBackground({ type: 'retry', src, format }));
      });
    }
  }
  const close = addButton('close', () => window.close());
  close.dataset.keepEnabled = '1';
  $('title').focus();
  document.body.dataset.ready = '1';
}

main();
