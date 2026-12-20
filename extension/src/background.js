// Service worker: adds the right-click menu, asks for access to an image's site when needed,
// has the offscreen document convert the image, and saves the result with the downloads API.
// No analytics, no remote code, no network requests other than fetching the image itself.

import { credentialsFor, isPrivateHost } from './lib/convert.js';
import { isErrorCode } from './lib/errors.js';
import { asciiFilename, buildFilename, originalFilename } from './lib/filename.js';
import { FORMATS, FORMAT_IDS, MENU_PARENT_ID, formatFromMenuId, isFormatId, menuIdFor } from './lib/formats.js';
import { encoderQuality, loadSettings } from './lib/settings.js';
import { classifySource } from './lib/source.js';

const OFFSCREEN_PATH = 'src/offscreen.html';
const STATUS_PATH = 'pages/status.html';
const STATUS_WINDOW_KEY = 'statusWindowId';
const PENDING_PREFIX = 'pending:';

/** @typedef {{ok: true, downloadId: number, filename?: string} | {ok: false, code: string, detail?: string, sourceType?: string, reported?: boolean}} SaveResult */

const errText = (/** @type {unknown} */ e) => (e instanceof Error ? e.message : String(e));

// ---------- Menu ----------

export async function createMenus() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: MENU_PARENT_ID, title: chrome.i18n.getMessage('menuParent'), contexts: ['image'] });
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
    // Not in a user gesture: check whether we already have it.
    const has = await chrome.permissions.contains({ origins: [pattern] });
    return has ? 'granted' : 'needs_prompt';
  }
}

// ---------- Status window (one at a time, reused) ----------

/** Shows a small window explaining what went wrong, or asking for access (one at a time). */
/** @type {Promise<unknown>} */
let statusLock = Promise.resolve();

export function showStatus(/** @type {Record<string, string>} */ params) {
  const run = statusLock.then(() => openStatus(params), () => openStatus(params));
  statusLock = run.catch(() => {});
  return run;
}

/** @param {Record<string, string>} params */
async function openStatus(params) {
  const url = chrome.runtime.getURL(`${STATUS_PATH}?${new URLSearchParams(params)}`);
  const stored = (await chrome.storage.session.get(STATUS_WINDOW_KEY))[STATUS_WINDOW_KEY];
  if (typeof stored === 'number') {
    try {
      const win = await chrome.windows.get(stored, { populate: true });
      const tab = win.tabs?.[0];
      // Only ever reuse our own popup showing our own page.
      const ours = chrome.runtime.getURL(STATUS_PATH);
      // tab.url is empty until the first load commits; pendingUrl holds it meanwhile.
      if (win.type === 'popup' && tab?.id !== undefined && (tab.url || tab.pendingUrl || '').startsWith(ours)) {
        await chrome.tabs.update(tab.id, { url });
        await chrome.windows.update(stored, { focused: true });
        return;
      }
    } catch {
      // The window was closed; open a new one.
    }
  }
  const win = await chrome.windows.create({ url, type: 'popup', width: 500, height: 480, focused: true });
  if (win?.id !== undefined) await chrome.storage.session.set({ [STATUS_WINDOW_KEY]: win.id });
}

// ---------- Offscreen document ----------
// Creating and closing run one at a time (a simple lock). It is closed only when no conversion
// is running and no download is still reading from it.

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
    await sweepPending();
    if ((await pendingKeys()).length > 0 || activeJobs > 0) return;
    if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => {});
  });
}

/** @param {object} msg */
async function toOffscreen(msg) {
  try {
    return await chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  } catch (e) {
    if (!errText(e).includes('Receiving end does not exist')) throw e;
    await ensureOffscreen();
    return chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
  }
}

// ---------- Pending downloads ----------
// One storage.session key per download (memory only), so parallel saves never overwrite each
// other. The record lets us free the converted file and report a failed save.

/** @typedef {{url: string, src: string, format: string}} PendingRecord */

async function pendingKeys() {
  return Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith(PENDING_PREFIX));
}

/**
 * Finishes records whose download is gone or no longer running (for example after the
 * service worker was stopped and missed the event).
 */
async function sweepPending() {
  for (const key of await pendingKeys()) {
    const id = Number(key.slice(PENDING_PREFIX.length));
    const [item] = await chrome.downloads.search({ id });
    if (!item || item.state !== 'in_progress') await finishDownload(id, item?.error, { skipClose: true });
  }
}

/** Download ids being finished right now, so two events never report the same one twice. */
const finishing = new Set();

/**
 * @param {number} downloadId
 * @param {string} [error] Chrome's interrupt reason, if the download failed
 * @param {{skipClose?: boolean}} [opts]
 */
async function finishDownload(downloadId, error, opts = {}) {
  if (finishing.has(downloadId)) return;
  finishing.add(downloadId);
  try {
    await finishDownloadOnce(downloadId, error, opts);
  } finally {
    finishing.delete(downloadId);
  }
}

/**
 * @param {number} downloadId
 * @param {string} [error]
 * @param {{skipClose?: boolean}} [opts]
 */
async function finishDownloadOnce(downloadId, error, opts = {}) {
  const key = PENDING_PREFIX + downloadId;
  const rec = /** @type {PendingRecord | undefined} */ ((await chrome.storage.session.get(key))[key]);
  if (!rec || typeof rec.url !== 'string') return;
  await chrome.storage.session.remove(key);
  if (await hasOffscreen()) await toOffscreen({ type: 'revoke', url: rec.url }).catch(() => {});
  if (error && error !== 'USER_CANCELED') {
    await showStatus({ code: 'download_failed', src: rec.src, format: rec.format, detail: error.slice(0, 40) });
  }
  if (!opts.skipClose) await closeOffscreenIfIdle();
}

/** @param {chrome.downloads.DownloadDelta} delta */
export async function onDownloadChanged(delta) {
  const state = delta.state?.current;
  if (state === 'complete' || state === 'interrupted') {
    let error = delta.error?.current;
    if (state === 'interrupted' && !error) error = (await chrome.downloads.search({ id: delta.id }))[0]?.error;
    await finishDownload(delta.id, state === 'interrupted' ? error ?? 'FAILED' : undefined);
  }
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
    if (ascii === filename || !errText(e).includes('Invalid filename')) throw e;
    return chrome.downloads.download({ url, filename: ascii, saveAs, conflictAction: 'uniquify' });
  }
}

/**
 * Converts and saves.
 * @param {string} src
 * @param {import('./lib/formats.js').FormatId} format
 * @param {string} [pageUrl] the page or frame showing the image, to decide whether cookies go along
 * @returns {Promise<SaveResult>}
 */
export async function saveConverted(src, format, pageUrl) {
  activeJobs++;
  try {
    const settings = await loadSettings();
    await ensureOffscreen();
    const res = await toOffscreen({
      type: 'convert',
      src,
      format,
      quality: encoderQuality(settings, format),
      credentials: credentialsFor(src, pageUrl),
      allowPrivate: pagePrivate(pageUrl),
    });
    if (!res?.ok) {
      return { ok: false, code: isErrorCode(res?.code) ? res.code : 'decode_failed', detail: res?.detail, sourceType: res?.sourceType };
    }
    let downloadId;
    try {
      downloadId = await startDownload(res.url, buildFilename(src, format), settings.askWhereToSave);
    } catch (e) {
      await toOffscreen({ type: 'revoke', url: res.url }).catch(() => {});
      return { ok: false, code: 'download_failed' };
    }
    /** @type {PendingRecord} */
    const rec = { url: res.url, src: src.startsWith('data:') ? '' : src, format };
    await chrome.storage.session.set({ [PENDING_PREFIX + downloadId]: rec });
    // A small file can finish before the line above runs; its event then found no record.
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (!item || item.state !== 'in_progress') void finishDownload(downloadId, item?.state === 'interrupted' ? item.error : undefined);
    return { ok: true, downloadId };
  } catch (e) {
    return { ok: false, code: 'decode_failed' };
  } finally {
    activeJobs--;
  }
}

/**
 * Saves the original file unconverted, under a name we choose (never the server's), and only
 * when we know it is a plain image type.
 * @param {string} src
 * @param {string} [sourceType]
 * @returns {Promise<SaveResult>}
 */
export async function saveOriginal(src, sourceType) {
  if (classifySource(src).kind !== 'http') return { ok: false, code: 'unsupported_url' };
  const filename = originalFilename(src, sourceType || undefined);
  if (!filename) return { ok: false, code: 'not_image' };
  const settings = await loadSettings();
  try {
    return { ok: true, downloadId: await startDownload(src, filename, settings.askWhereToSave) };
  } catch {
    return { ok: false, code: 'download_failed' };
  }
}

/**
 * Runs a save and reports any failure in the status window.
 * @param {string} src
 * @param {import('./lib/formats.js').FormatId} format
 * @param {string} [pageUrl]
 * @returns {Promise<SaveResult>}
 */
export async function saveAndReport(src, format, pageUrl) {
  const result = await saveConverted(src, format, pageUrl);
  if (!result.ok) {
    /** @type {Record<string, string>} */
    const params = { code: result.code, src: src.startsWith('data:') ? '' : src, format };
    if (result.detail) params.detail = result.detail.slice(0, 40);
    if (result.sourceType) params.type = result.sourceType;
    if (pageUrl && classifySource(pageUrl).kind === 'http') params.page = pageUrl;
    await showStatus(params);
    return { ...result, reported: true };
  }
  return result;
}

/** @param {string | undefined} pageUrl */
function pagePrivate(pageUrl) {
  return !!pageUrl && classifySource(pageUrl).kind === 'http' && isPrivateHost(new URL(pageUrl).hostname);
}

// ---------- Click handling ----------

/**
 * @param {Pick<chrome.contextMenus.OnClickData, 'menuItemId' | 'srcUrl' | 'pageUrl' | 'frameUrl'>} info
 * @returns {Promise<SaveResult | {ok: false, code: string}>}
 */
export async function onMenuClick(info) {
  const format = formatFromMenuId(info.menuItemId);
  if (!format) return { ok: false, code: 'ignored' };
  const src = info.srcUrl ?? '';
  const pageUrl = info.frameUrl || info.pageUrl || '';
  const source = classifySource(src);

  if (source.kind === 'unsupported') {
    await showStatus({ code: 'unsupported_url', reason: source.reason, format });
    return { ok: false, code: 'unsupported_url' };
  }
  if (source.kind === 'http') {
    // A public page must not be able to point us at a device on the person's own network.
    const page = classifySource(pageUrl);
    if (isPrivateHost(new URL(src).hostname) && !pagePrivate(pageUrl)) {
      await showStatus({ code: 'private_network', format });
      return { ok: false, code: 'private_network' };
    }
    const access = await requestSiteAccess(source.pattern);
    if (access !== 'granted') {
      /** @type {Record<string, string>} */
      const params = { code: 'permission_needed', src, format };
      if (access === 'denied') params.denied = '1';
      if (page.kind === 'http') params.page = pageUrl;
      await showStatus(params);
      return { ok: false, code: 'permission_needed' };
    }
  }
  return saveAndReport(src, format, pageUrl);
}

// ---------- Messages from the extension's own pages ----------

/** @param {any} msg */
async function onPageMessage(msg) {
  if (msg.type === 'retry' && isFormatId(msg.format) && typeof msg.src === 'string') {
    const source = classifySource(msg.src);
    if (source.kind !== 'http') return { ok: false, code: 'unsupported_url' };
    if (!(await chrome.permissions.contains({ origins: [source.pattern] }))) return { ok: false, code: 'permission_needed' };
    const page = typeof msg.page === 'string' && classifySource(msg.page).kind === 'http' ? msg.page : undefined;
    return saveAndReport(msg.src, msg.format, page);
  }
  if (msg.type === 'saveOriginal' && typeof msg.src === 'string') {
    return saveOriginal(msg.src, typeof msg.sourceType === 'string' ? msg.sourceType : undefined);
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

chrome.windows.onRemoved.addListener(async (windowId) => {
  const stored = (await chrome.storage.session.get(STATUS_WINDOW_KEY))[STATUS_WINDOW_KEY];
  if (stored === windowId) await chrome.storage.session.remove(STATUS_WINDOW_KEY);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'background') return false;
  // Only our own extension pages may ask for a save; web pages cannot message us at all.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('pages/'))) return false;
  onPageMessage(msg).then(sendResponse, () => sendResponse({ ok: false, code: 'decode_failed' }));
  return true;
});

// After a restart, free anything a stopped worker left behind.
void closeOffscreenIfIdle();
