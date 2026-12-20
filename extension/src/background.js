// Service worker: adds the right-click menu, asks for access to an image's site when needed,
// has the offscreen document convert the image, and saves the result with the downloads API.
// No analytics, no remote code, no network requests other than fetching the image itself.

import { isErrorCode } from './lib/errors.js';
import { asciiFilename, buildFilename } from './lib/filename.js';
import { FORMATS, FORMAT_IDS, MENU_PARENT_ID, formatFromMenuId, isFormatId, menuIdFor } from './lib/formats.js';
import { encoderQuality, loadSettings } from './lib/settings.js';
import { classifySource } from './lib/source.js';

const OFFSCREEN_PATH = 'src/offscreen.html';
const STATUS_PATH = 'pages/status.html';

// ---------- Menu ----------

export async function createMenus() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU_PARENT_ID,
    title: chrome.i18n.getMessage('menuParent'),
    contexts: ['image'],
  });
  for (const format of FORMAT_IDS) {
    chrome.contextMenus.create({
      id: menuIdFor(format),
      parentId: MENU_PARENT_ID,
      title: chrome.i18n.getMessage('menuFormat', [FORMATS[format].label]),
      contexts: ['image'],
    });
  }
}

// ---------- Site access ----------

/**
 * Asks for access to one site. Must be the first await after the click, so Chrome still
 * counts it as part of the person's click (a "user gesture").
 * @param {string} pattern
 * @returns {Promise<'granted' | 'denied' | 'needs_prompt'>}
 */
export async function requestSiteAccess(pattern) {
  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    return granted ? 'granted' : 'denied';
  } catch {
    // Not in a user gesture (e.g. Chrome changed the rules): check whether we already have it.
    const has = await chrome.permissions.contains({ origins: [pattern] });
    return has ? 'granted' : 'needs_prompt';
  }
}

// ---------- Status window ----------

/**
 * Opens a small window explaining what went wrong, or asking for access.
 * @param {Record<string, string>} params
 */
export async function showStatus(params) {
  const url = chrome.runtime.getURL(`${STATUS_PATH}?${new URLSearchParams(params)}`);
  await chrome.windows.create({ url, type: 'popup', width: 480, height: 420, focused: true });
}

// ---------- Offscreen document ----------
// Creating and closing the offscreen document run one at a time (a simple lock), and it is
// only closed when no conversion is running and no download is still reading from it.

/** @type {Promise<unknown>} */
let lifecycle = Promise.resolve();
let activeJobs = 0;

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function withLifecycleLock(fn) {
  const run = lifecycle.then(fn, fn);
  lifecycle = run.catch(() => {});
  return run;
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

function ensureOffscreen() {
  return withLifecycleLock(async () => {
    if (await hasOffscreen()) return;
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification: 'Convert the image the user right-clicked into PNG, JPG or WebP and hand it to the downloads API.',
    });
  });
}

function closeOffscreenIfIdle() {
  return withLifecycleLock(async () => {
    if (activeJobs > 0) return;
    if ((await pendingIds()).length > 0) return;
    if (activeJobs > 0) return;
    if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => {});
  });
}

/** @param {object} msg */
async function toOffscreen(msg) {
  try {
    return await chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  } catch (e) {
    // The document may have been closed by Chrome; create it again and retry once.
    if (!String(e instanceof Error ? e.message : e).includes('Receiving end does not exist')) throw e;
    await ensureOffscreen();
    return chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  }
}

// ---------- Pending downloads (so blob URLs are freed when the save finishes) ----------
// One storage.session key per download (memory only, cleared when Chrome closes), so
// parallel saves never overwrite each other's records.

const PENDING_PREFIX = 'pending:';

async function pendingIds() {
  const all = await chrome.storage.session.get(null);
  return Object.keys(all).filter((k) => k.startsWith(PENDING_PREFIX));
}

/** @param {number} downloadId */
async function finishDownload(downloadId) {
  const key = PENDING_PREFIX + downloadId;
  const r = await chrome.storage.session.get(key);
  const url = r[key];
  if (typeof url !== 'string') return;
  await chrome.storage.session.remove(key);
  if (await hasOffscreen()) await toOffscreen({ type: 'revoke', url }).catch(() => {});
  await closeOffscreenIfIdle();
}

/** @param {chrome.downloads.DownloadDelta} delta */
export async function onDownloadChanged(delta) {
  const state = delta.state?.current;
  if (state === 'complete' || state === 'interrupted') await finishDownload(delta.id);
}

// ---------- Saving ----------

/**
 * @param {string} url
 * @param {string} filename
 * @param {boolean} saveAs
 */
async function startDownload(url, filename, saveAs) {
  try {
    return await chrome.downloads.download({ url, filename, saveAs, conflictAction: 'uniquify' });
  } catch (e) {
    // Some systems cannot store non-ASCII file names; Chrome then says "Invalid filename".
    const ascii = asciiFilename(filename);
    if (ascii === filename || !String(e instanceof Error ? e.message : e).includes('Invalid filename')) throw e;
    return chrome.downloads.download({ url, filename: ascii, saveAs, conflictAction: 'uniquify' });
  }
}

/**
 * Converts and saves. Returns a result object (used by tests and the status page).
 * @param {string} src
 * @param {import('./lib/formats.js').FormatId} format
 * @returns {Promise<{ok: true, downloadId: number, filename: string} | {ok: false, code: string, detail?: string}>}
 */
export async function saveConverted(src, format) {
  activeJobs++;
  try {
    const settings = await loadSettings();
    await ensureOffscreen();
    const res = await toOffscreen({ type: 'convert', src, format, quality: encoderQuality(settings, format) });
    if (!res?.ok) return { ok: false, code: isErrorCode(res?.code) ? res.code : 'decode_failed', detail: res?.detail };
    const filename = buildFilename(src, format);
    let downloadId;
    try {
      downloadId = await startDownload(res.url, filename, settings.askWhereToSave);
    } catch (e) {
      await toOffscreen({ type: 'revoke', url: res.url }).catch(() => {});
      return { ok: false, code: 'download_failed', detail: e instanceof Error ? e.message : String(e) };
    }
    await chrome.storage.session.set({ [PENDING_PREFIX + downloadId]: res.url });
    // A small file can finish before the line above runs, so its "complete" event found no
    // record. Check once more now that the record exists.
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (!item || item.state !== 'in_progress') void finishDownload(downloadId);
    return { ok: true, downloadId, filename };
  } catch (e) {
    return { ok: false, code: 'decode_failed', detail: e instanceof Error ? e.message : String(e) };
  } finally {
    activeJobs--;
  }
}

/**
 * Saves the original file without converting it (offered when conversion is impossible).
 * @param {string} src
 */
export async function saveOriginal(src) {
  const info = classifySource(src);
  if (info.kind === 'unsupported') return { ok: false, code: 'unsupported_url' };
  const settings = await loadSettings();
  try {
    const downloadId = await chrome.downloads.download({ url: src, saveAs: settings.askWhereToSave, conflictAction: 'uniquify' });
    return { ok: true, downloadId };
  } catch (e) {
    return { ok: false, code: 'download_failed', detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Runs a save and reports any failure in the status window.
 * @param {string} src
 * @param {import('./lib/formats.js').FormatId} format
 */
export async function saveAndReport(src, format) {
  const result = await saveConverted(src, format);
  if (!result.ok) {
    /** @type {Record<string, string>} */
    const params = { code: result.code, src: src.startsWith('data:') ? '' : src, format };
    if (result.detail) params.detail = result.detail.slice(0, 200);
    await showStatus(params);
  }
  return result;
}

// ---------- Click handling ----------

/**
 * @param {chrome.contextMenus.OnClickData} info
 * @returns {Promise<object>}
 */
export async function onMenuClick(info) {
  const format = formatFromMenuId(info.menuItemId);
  if (!format) return { ok: false, code: 'ignored' };
  const src = info.srcUrl ?? '';
  const source = classifySource(src);

  if (source.kind === 'unsupported') {
    await showStatus({ code: 'unsupported_url', reason: source.reason, format });
    return { ok: false, code: 'unsupported_url' };
  }
  if (source.kind === 'http') {
    const access = await requestSiteAccess(source.pattern);
    if (access === 'denied') return { ok: false, code: 'permission_denied' };
    if (access === 'needs_prompt') {
      await showStatus({ code: 'permission_needed', src, format });
      return { ok: false, code: 'permission_needed' };
    }
  }
  return saveAndReport(src, format);
}

// ---------- Messages from the extension's own pages ----------

/**
 * @param {any} msg
 * @param {chrome.runtime.MessageSender} sender
 */
async function onPageMessage(msg, sender) {
  if (msg.type === 'retry' && isFormatId(msg.format) && typeof msg.src === 'string') {
    const source = classifySource(msg.src);
    if (source.kind === 'unsupported') return { ok: false, code: 'unsupported_url' };
    if (source.kind === 'http' && !(await chrome.permissions.contains({ origins: [source.pattern] }))) {
      return { ok: false, code: 'permission_needed' };
    }
    return saveAndReport(msg.src, msg.format);
  }
  if (msg.type === 'saveOriginal' && typeof msg.src === 'string') {
    return saveOriginal(msg.src);
  }
  return { ok: false, code: 'unknown_message' };
}

// ---------- Listeners (registered synchronously at start-up, as MV3 requires) ----------

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await createMenus();
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('pages/options.html?welcome=1') });
  }
});

chrome.action.onClicked.addListener(() => {
  void chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info) => {
  void onMenuClick(info);
});

chrome.downloads.onChanged.addListener((delta) => {
  void onDownloadChanged(delta);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'background') return false;
  // Only our own extension pages may ask for a save; web pages cannot message us at all.
  const pagesBase = chrome.runtime.getURL('pages/');
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(pagesBase)) return false;
  onPageMessage(msg, sender).then(sendResponse);
  return true;
});
