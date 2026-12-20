// Small window that explains a failed save, or asks for access to the image's site.
// Everything shown comes from this page's own address, which only this extension can open,
// and is written as text, never as HTML.

import { isErrorCode, OFFER_ORIGINAL } from '../src/lib/errors.js';
import { originalFilename } from '../src/lib/filename.js';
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
  private_network: ['statusPrivateNetworkTitle', 'statusPrivateNetworkBody'],
};

// Only our own fixed details are shown: HTTP status codes, "timeout", "network", Chrome's
// download error codes. Anything else (which could be text chosen by a website) is dropped.
const SAFE_DETAIL = /^(HTTP \d{3}|timeout|network|[A-Z_]{3,40})$/;
const SOURCE_TYPES = ['png', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg', 'tiff'];

/**
 * @param {string} labelKey
 * @param {() => Promise<void>} onClick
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

function setBusy(/** @type {boolean} */ busy) {
  for (const b of $('actions').querySelectorAll('button')) {
    if (b.dataset.keepEnabled !== '1') /** @type {HTMLButtonElement} */ (b).disabled = busy;
  }
}

/**
 * Sends a request to the background and shows the outcome here, unless the background has
 * already replaced this window's content with a new message.
 * @param {object} msg
 */
async function run(msg) {
  setBusy(true);
  say(t('statusSaving'));
  /** @type {any} */
  let result;
  try {
    result = await chrome.runtime.sendMessage({ target: 'background', ...msg });
  } catch {
    result = { ok: false, code: 'download_failed' };
  }
  if (result?.ok) {
    say(t('statusSavedTitle'), 'ok');
    setTimeout(() => window.close(), 2500);
    return;
  }
  if (result?.reported) return; // this window now shows the new message
  const [titleKey] = TEXT[isErrorCode(result?.code) ? result.code : 'download_failed'];
  say(t(titleKey), 'bad');
  setBusy(false);
}

function main() {
  localize();
  const params = new URLSearchParams(location.search);
  const code = params.get('code') ?? '';
  const src = params.get('src') ?? '';
  const format = params.get('format') ?? '';
  const page = params.get('page') ?? '';
  const detail = params.get('detail') ?? '';
  const type = params.get('type') ?? '';
  const sourceType = SOURCE_TYPES.includes(type) ? type : '';
  const known = isErrorCode(code) ? code : 'decode_failed';
  const [titleKey, bodyKey] = TEXT[known];
  $('title').textContent = t(titleKey);
  let body = t(bodyKey);
  if (known === 'permission_needed' && params.get('denied') === '1') body = t('statusPermissionDeniedBody');
  if (known === 'unsupported_url' && params.get('reason') === 'scheme') body = t('statusLocalFileBody');
  $('body').textContent = body;
  if (SAFE_DETAIL.test(detail)) {
    $('detail').textContent = detail;
    $('detail-box').hidden = false;
  }

  const source = classifySource(src);
  const http = source.kind === 'http' ? source : null;
  const canSaveOriginal = http && OFFER_ORIGINAL.includes(known) && originalFilename(src, sourceType || undefined) !== null;

  if (known === 'permission_needed' && http && isFormatId(format)) {
    $('site').textContent = t('permissionSiteLine', [new URL(http.origin).host]);
    $('site').hidden = false;
    addButton('allowAndSave', async () => {
      // This click is the user gesture Chrome needs to show its permission prompt.
      const granted = await chrome.permissions.request({ origins: [http.pattern] });
      if (!granted) {
        say(t('statusDeniedBody'), 'bad');
        return;
      }
      await run({ type: 'retry', src, format, page });
    }, true);
  }
  if (canSaveOriginal) {
    addButton('saveOriginal', () => run({ type: 'saveOriginal', src, sourceType }), known !== 'permission_needed');
  }
  if (http && isFormatId(format) && known === 'fetch_failed') {
    addButton('tryAgain', () => run({ type: 'retry', src, format, page }));
  }
  const close = addButton('close', async () => window.close());
  close.dataset.keepEnabled = '1';
  $('title').focus();
  document.body.dataset.ready = '1';
}

main();
