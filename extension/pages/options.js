// Settings page: quality, "ask where to save", and the list of sites the person has allowed.

import { LINKS } from '../src/lib/links.js';
import { loadSettings, saveSettings } from '../src/lib/settings.js';
import { ALL_SITES_PATTERNS, hostFromPattern } from '../src/lib/source.js';
import { localize, t } from './i18n.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

function setLinks() {
  /** @type {[string, string][]} */
  const map = [['privacy-link', LINKS.privacy], ['source-link', LINKS.source], ['support-link', LINKS.support], ['made-by', LINKS.esote], ['brand-link', LINKS.esote]];
  for (const [id, href] of map) {
    const a = /** @type {HTMLAnchorElement} */ ($(id));
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
}

let savedTimer = 0;
function announceSaved() {
  const el = $('saved');
  el.textContent = t('saved');
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => (el.textContent = ''), 2500);
}

/** @param {HTMLInputElement} input @param {HTMLOutputElement} out */
function showQuality(input, out) {
  const text = t('qualityValue', [input.value]);
  out.value = text;
  input.setAttribute('aria-valuetext', text);
}

async function initSettings() {
  const s = await loadSettings();
  for (const key of /** @type {const} */ (['jpgQuality', 'webpQuality'])) {
    const input = /** @type {HTMLInputElement} */ ($(key));
    const out = /** @type {HTMLOutputElement} */ ($(`${key}Out`));
    input.value = String(s[key]);
    showQuality(input, out);
    input.addEventListener('input', () => showQuality(input, out));
    input.addEventListener('change', async () => {
      await saveSettings({ [key]: Number(input.value) });
      announceSaved();
    });
  }
  const ask = /** @type {HTMLInputElement} */ ($('askWhereToSave'));
  ask.checked = s.askWhereToSave;
  ask.addEventListener('change', async () => {
    await saveSettings({ askWhereToSave: ask.checked });
    announceSaved();
  });
}

async function renderAccess() {
  const all = /** @type {HTMLInputElement} */ ($('allSites'));
  all.checked = await chrome.permissions.contains({ origins: [...ALL_SITES_PATTERNS] });
  const { origins = [] } = await chrome.permissions.getAll();
  const list = $('sites');
  list.replaceChildren();
  const sites = origins
    .map((pattern) => ({ pattern, host: hostFromPattern(pattern) }))
    .filter((s) => s.host !== null)
    .sort((a, b) => String(a.host).localeCompare(String(b.host)));
  for (const { pattern, host } of sites) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'host';
    name.textContent = /** @type {string} */ (host);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = t('removeLabel');
    btn.setAttribute('aria-label', t('removeSite', [/** @type {string} */ (host)]));
    btn.addEventListener('click', async () => {
      await chrome.permissions.remove({ origins: [pattern] });
      await renderAccess();
      $('sites-title').focus();
    });
    li.append(name, btn);
    list.append(li);
  }
  if (all.checked) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'host';
    name.textContent = t('allSitesListItem');
    li.append(name);
    list.prepend(li);
  }
  $('no-sites').hidden = sites.length > 0 || all.checked;
}

function initAccess() {
  const all = /** @type {HTMLInputElement} */ ($('allSites'));
  all.addEventListener('change', async () => {
    if (all.checked) {
      // Runs inside the click, so Chrome shows its permission prompt.
      const granted = await chrome.permissions.request({ origins: [...ALL_SITES_PATTERNS] });
      all.checked = granted;
    } else {
      await chrome.permissions.remove({ origins: [...ALL_SITES_PATTERNS] });
    }
    await renderAccess();
  });
  $('sites-title').tabIndex = -1;
  chrome.permissions.onAdded.addListener(() => void renderAccess());
  chrome.permissions.onRemoved.addListener(() => void renderAccess());
}

async function main() {
  localize();
  setLinks();
  $('version').textContent = t('versionLine', [chrome.runtime.getManifest().version]);
  if (new URLSearchParams(location.search).get('welcome') === '1') $('welcome').hidden = false;
  initAccess();
  await Promise.all([initSettings(), renderAccess()]);
  document.body.dataset.ready = '1';
}

void main();
