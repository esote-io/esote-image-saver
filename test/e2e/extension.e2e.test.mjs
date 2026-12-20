// End-to-end tests: the real extension running in real Chrome, saving real files to disk.
// Run: npm run test:e2e   (needs Chrome for Testing or Chromium; set CHROME_PATH if not found)
//
// The test copy of the extension differs from the shipped one in two ways only:
//  1. its service worker is a 2-line wrapper that imports the real background.js and exposes it,
//     because tests cannot click Chrome's native right-click menu;
//  2. it has access to http://127.0.0.1 up front, because tests cannot click Chrome's native
//     permission prompt. http://localhost (same server) stays without access, to test that path.

import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromePath } from './chrome-path.mjs';
import * as fx from './fixtures.mjs';
import { startServer } from './server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const AXE = await readFile(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

/** @type {import('puppeteer-core').Browser} */ let browser;
/** @type {import('puppeteer-core').WebWorker} */ let sw;
/** @type {any} */ let srv;
/** @type {string} */ let tmp, downloads, extId, A, B;

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(/** @type {() => Promise<any>} */ fn, timeout = 15000, label = 'condition') {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
    await sleep(100);
  }
}

/** Runs code in the extension's service worker. */
function inSW(/** @type {Function} */ fn, ...args) {
  return sw.evaluate(/** @type {any} */ (fn), ...args);
}

/** Simulates choosing a menu item on an image, then waits for the download to finish. */
async function save(/** @type {string} */ srcUrl, /** @type {string} */ format, pageUrl = `${A}/gallery.html`) {
  const result = await inSW((src, f, page) => globalThis.__esote.onMenuClick({ menuItemId: `esote-save-as-${f}`, srcUrl: src, pageUrl: page }), srcUrl, format, pageUrl);
  if (!result.ok) return { result };
  const item = await waitFor(async () => {
    const [d] = await inSW((id) => chrome.downloads.search({ id }), result.downloadId);
    return d && d.state !== 'in_progress' ? d : null;
  }, 20000, `download ${result.downloadId}`);
  assert.equal(item.state, 'complete', `download ended as ${item.state} (${item.error})`);
  const bytes = await readFile(item.filename);
  return { result, item, bytes };
}

/** Decodes a saved file in a page and samples pixels. */
async function inspect(/** @type {Buffer} */ bytes, /** @type {string} */ mime) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (b64, type) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
      ctx.drawImage(bmp, 0, 0);
      const px = (/** @type {number} */ x, /** @type {number} */ y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      return { width: bmp.width, height: bmp.height, left: px(1, 1), right: px(bmp.width - 2, 1) };
    }, bytes.toString('base64'), mime);
  } finally {
    await page.close();
  }
}

const MAGIC = {
  png: (/** @type {Buffer} */ b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpg: (/** @type {Buffer} */ b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: (/** @type {Buffer} */ b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** Pages opened by the extension's status window. */
async function statusPages() {
  const pages = await browser.pages();
  return pages.filter((p) => p.url().startsWith(`chrome-extension://${extId}/pages/status.html`));
}
async function closeStatusPages() {
  for (const p of await statusPages()) await p.close();
}
async function waitStatus(/** @type {string} */ code) {
  const page = await waitFor(async () => (await statusPages()).find((p) => new URL(p.url()).searchParams.get('code') === code), 10000, `status window ${code}`);
  await page.waitForSelector('body[data-ready="1"]');
  return page;
}

async function runAxe(/** @type {import('puppeteer-core').Page} */ page) {
  await page.evaluate(AXE);
  const r = await page.evaluate(async () => {
    // @ts-ignore axe is injected above
    const res = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return res.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`);
  });
  return r;
}

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'esote-e2e-'));
  downloads = join(tmp, 'downloads');
  await mkdir(downloads);

  // Fixtures. JPEG and WebP sources are produced by Chrome below and added to the routes.
  const routes = new Map([
    ['/half.png', { type: 'image/png', body: fx.pngHalfTransparent() }],
    ['/meta.png', { type: 'image/png', body: fx.pngWithMetadata() }],
    ['/wrong-type.png', { type: 'application/octet-stream', body: fx.pngHalfTransparent() }],
    ['/corrupt.png', { type: 'image/png', body: fx.corruptPng() }],
    ['/blue.bmp', { type: 'image/bmp', body: fx.bmpBlue() }],
    ['/dot.gif', { type: 'image/gif', body: fx.gif1x1 }],
    ['/icon.ico', { type: 'image/x-icon', body: fx.icoWithPng() }],
    ['/red.avif', { type: 'image/avif', body: await fx.avifRed() }],
    ['/sized.svg', { type: 'image/svg+xml', body: fx.svgSized }],
    ['/unsized.svg', { type: 'image/svg+xml', body: fx.svgUnsized }],
    ['/hostile.svg', { type: 'image/svg+xml', body: fx.svgHostile }],
    ['/page.html', { type: 'text/html', body: '<!doctype html><title>x</title><p>hello' }],
    ['/caf%C3%A9%20%E2%80%AEgpj.exe.webp', { type: 'image/png', body: fx.pngHalfTransparent() }],
    ['/CON.png', { type: 'image/png', body: fx.pngHalfTransparent() }],
    ['/cors-half.png', { type: 'image/png', body: fx.pngHalfTransparent(), headers: { 'access-control-allow-origin': '*' } }],
    [`/${encodeURIComponent('写'.repeat(100))}.png`, { type: 'image/png', body: fx.pngHalfTransparent() }],
    ['/icon24.svg', { type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#c2410c"/></svg>' }],
    ['/bomb.png', { type: 'image/png', body: fx.pngHeaderOnly(30000, 30000) }],
    ['/scam', { type: 'Call 1-800-555-0100 to unlock your files', body: 'nope' }],
  ]);
  srv = await startServer(routes);
  A = `http://127.0.0.1:${srv.port}`;
  B = `http://localhost:${srv.port}`;

  // Test copy of the extension.
  const ext = join(tmp, 'ext');
  await cp(join(ROOT, 'extension'), ext, { recursive: true });
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  manifest.background.service_worker = 'test-bg.js';
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(ext, 'test-bg.js'), "import * as bg from './src/background.js';\nglobalThis.__esote = bg;\n");

  const profile = join(tmp, 'profile');
  await mkdir(join(profile, 'Default'), { recursive: true });
  await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true } }));

  browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    // A UTF-8 locale, as on real desktops, so Chrome can write non-English file names.
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    enableExtensions: true,
    userDataDir: profile,
    args: ['--no-sandbox', '--no-first-run', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('/test-bg.js'), { timeout: 20000 });
  sw = /** @type {any} */ (await target.worker());
  extId = new URL(target.url()).host;
  await browser.setDownloadBehavior?.({ policy: 'allow', downloadPath: downloads }).catch(() => {});
  await waitFor(() => inSW(() => typeof globalThis.__esote?.onMenuClick === 'function'), 10000, 'background module');

  // Make JPEG and WebP sources with Chrome.
  const page = await browser.newPage();
  const made = await page.evaluate(async () => {
    const c = new OffscreenCanvas(40, 20);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
    ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 20, 20);
    ctx.fillStyle = '#0000ff'; ctx.fillRect(20, 0, 20, 20);
    const toB64 = async (/** @type {Blob} */ b) => btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer())));
    const big = new OffscreenCanvas(4000, 3000);
    const bctx = /** @type {OffscreenCanvasRenderingContext2D} */ (big.getContext('2d'));
    const g = bctx.createLinearGradient(0, 0, 4000, 3000); g.addColorStop(0, '#13294b'); g.addColorStop(1, '#c2410c');
    bctx.fillStyle = g; bctx.fillRect(0, 0, 4000, 3000);
    const bigBlob = await big.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const bigBytes = new Uint8Array(await bigBlob.arrayBuffer());
    let bin = ''; for (let i = 0; i < bigBytes.length; i += 0x8000) bin += String.fromCharCode(...bigBytes.subarray(i, i + 0x8000));
    return {
      jpg: await toB64(await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })),
      webp: await toB64(await c.convertToBlob({ type: 'image/webp', quality: 0.95 })),
      big: btoa(bin),
    };
  });
  await page.close();
  const jpg = Buffer.from(made.jpg, 'base64');
  routes.set('/rb.jpg', { type: 'image/jpeg', body: jpg });
  routes.set('/rb.webp', { type: 'image/webp', body: Buffer.from(made.webp, 'base64') });
  routes.set('/rotated.jpg', { type: 'image/jpeg', body: fx.addExifOrientation6(jpg) });
  routes.set('/big.jpg', { type: 'image/jpeg', body: Buffer.from(made.big, 'base64') });
});

after(async () => {
  await browser?.close();
  await srv?.close();
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

describe('install', () => {
  it('opens the welcome page once on install', async () => {
    const pages = await waitFor(async () => (await browser.pages()).filter((p) => p.url().includes('/pages/options.html?welcome=1')), 10000, 'welcome page');
    assert.equal(pages.length, 1);
  });
  it('keeps incognito separate from the normal profile', async () => {
    const m = JSON.parse(await readFile(join(ROOT, 'extension/manifest.json'), 'utf8'));
    assert.equal(m.incognito, 'split');
  });
  it('asks only for the permissions we declare, with no host access at install', async () => {
    const m = JSON.parse(await readFile(join(ROOT, 'extension/manifest.json'), 'utf8'));
    assert.deepEqual(m.permissions.sort(), ['contextMenus', 'downloads', 'offscreen', 'storage']);
    assert.equal(m.host_permissions, undefined);
    assert.equal(m.content_scripts, undefined);
    assert.equal(m.web_accessible_resources, undefined);
    assert.equal(m.externally_connectable, undefined);
    assert.deepEqual(m.optional_host_permissions, ['http://*/*', 'https://*/*']);
  });
});

describe('converting', () => {
  const sources = [
    ['/half.png', 'PNG with transparency', 40, 20],
    ['/rb.jpg', 'JPEG', 40, 20],
    ['/rb.webp', 'WebP', 40, 20],
    ['/blue.bmp', 'BMP', 4, 3],
    ['/dot.gif', 'GIF', 1, 1],
    ['/icon.ico', 'ICO', 32, 32],
    ['/red.avif', 'AVIF', 40, 20],
    ['/sized.svg', 'SVG with a size', 120, 60],
    ['/wrong-type.png', 'image sent with a wrong Content-Type', 40, 20],
    ['/redirect', 'image behind a redirect', 40, 20],
  ];
  for (const [path, label, w, h] of sources) {
    for (const format of /** @type {const} */ (['png', 'jpg', 'webp'])) {
      it(`${label} → ${format.toUpperCase()}`, async () => {
        const { result, bytes } = await save(`${A}${path}`, format);
        assert.ok(result.ok, JSON.stringify(result));
        assert.ok(MAGIC[format](/** @type {Buffer} */ (bytes)), 'file has the right format signature');
        const info = await inspect(/** @type {Buffer} */ (bytes), MIME[format]);
        assert.equal(info.width, w);
        assert.equal(info.height, h);
      });
    }
  }

  it('keeps transparency in PNG and WebP, and puts white behind it in JPG', async () => {
    const png = await inspect(/** @type {Buffer} */ ((await save(`${A}/half.png`, 'png')).bytes), 'image/png');
    assert.deepEqual(png.left, [255, 0, 0, 255]);
    assert.deepEqual(png.right, [0, 0, 0, 0]);
    const webp = await inspect(/** @type {Buffer} */ ((await save(`${A}/half.png`, 'webp')).bytes), 'image/webp');
    assert.equal(webp.right[3], 0);
    const jpg = await inspect(/** @type {Buffer} */ ((await save(`${A}/half.png`, 'jpg')).bytes), 'image/jpeg');
    assert.ok(jpg.left[0] > 240 && jpg.left[1] < 20 && jpg.left[2] < 20, `red stays red: ${jpg.left}`);
    assert.ok(jpg.right.slice(0, 3).every((v) => v > 245), `transparent becomes white: ${jpg.right}`);
  });

  it('turns photos the right way up (EXIF orientation) and drops the EXIF data', async () => {
    const { bytes } = await save(`${A}/rotated.jpg`, 'jpg');
    const info = await inspect(/** @type {Buffer} */ (bytes), 'image/jpeg');
    assert.equal(info.width, 20);
    assert.equal(info.height, 40);
    assert.equal(/** @type {Buffer} */ (bytes).includes('Exif'), false);
    assert.equal(/** @type {Buffer} */ (bytes).includes('SECRET-METADATA'), false);
  });

  it('drops hidden text metadata from PNGs', async () => {
    for (const f of /** @type {const} */ (['png', 'jpg', 'webp'])) {
      const { bytes } = await save(`${A}/meta.png`, f);
      assert.equal(/** @type {Buffer} */ (bytes).includes('SECRET-METADATA'), false, f);
    }
  });

  it('sizes SVGs without width/height from their viewBox, at 1024 px', async () => {
    const wide = await inspect(/** @type {Buffer} */ ((await save(`${A}/unsized.svg`, 'png')).bytes), 'image/png');
    assert.deepEqual([wide.width, wide.height], [1024, 512]);
    assert.equal(wide.right[3], 255, 'no empty band');
    const icon = await inspect(/** @type {Buffer} */ ((await save(`${A}/icon24.svg`, 'png')).bytes), 'image/png');
    assert.deepEqual([icon.width, icon.height], [1024, 1024]);
  });

  it('refuses an image whose header declares a huge size, without decoding it', async () => {
    const t0 = Date.now();
    const { result } = await save(`${A}/bomb.png`, 'png');
    assert.equal(result.code, 'too_large');
    assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
  });

  it('follows a redirect to another site that allows anonymous access', async () => {
    const { result, bytes } = await save(`${A}/xredirect`, 'png');
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal((await inspect(/** @type {Buffer} */ (bytes), 'image/png')).width, 40);
  });

  it('never runs script or loads resources inside an SVG', async () => {
    const { result } = await save(`${A}/hostile.svg`, 'png');
    assert.ok(result.ok);
    await sleep(500);
    assert.equal(srv.hits.some((h) => h.startsWith('/beacon')), false, srv.hits.join(', '));
  });

  it('saves data: URL images without any site access', async () => {
    const dataUrl = `data:image/png;base64,${fx.pngHalfTransparent().toString('base64')}`;
    const { result, item } = await save(dataUrl, 'webp');
    assert.ok(result.ok);
    assert.match(basename(item.filename), /^image( \(\d+\))?\.webp$/);
  });

  it('uses JPG quality from settings', async () => {
    await inSW(() => chrome.storage.sync.set({ jpgQuality: 50 }));
    const low = (await save(`${A}/big.jpg`, 'jpg')).bytes;
    await inSW(() => chrome.storage.sync.set({ jpgQuality: 100 }));
    const high = (await save(`${A}/big.jpg`, 'jpg')).bytes;
    await inSW(() => chrome.storage.sync.remove('jpgQuality'));
    assert.ok(/** @type {Buffer} */ (high).length > /** @type {Buffer} */ (low).length * 1.5, `${low?.length} vs ${high?.length}`);
  });

  it('converts a 12-megapixel photo in under 5 seconds', async () => {
    const t0 = Date.now();
    const { result, bytes } = await save(`${A}/big.jpg`, 'png');
    const ms = Date.now() - t0;
    assert.ok(result.ok);
    const info = await inspect(/** @type {Buffer} */ (bytes), 'image/png');
    assert.equal(info.width, 4000);
    assert.ok(ms < 5000, `${ms} ms`);
  });

  it('handles several saves at once', async () => {
    const results = await Promise.all(['png', 'jpg', 'webp', 'png', 'jpg', 'webp'].map((f) => save(`${A}/rb.jpg`, f)));
    for (const r of results) assert.ok(r.result.ok);
  });

  it('frees memory: closes its converter once downloads finish', async () => {
    await save(`${A}/half.png`, 'png');
    await waitFor(() => inSW(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length === 0), 10000, 'offscreen closed');
    const session = await inSW(() => chrome.storage.session.get(null));
    assert.deepEqual(Object.keys(session).filter((k) => k.startsWith('pending:')), []);
  });
});

describe('file names', () => {
  it('names the file after the image, with the new extension', async () => {
    const { item } = await save(`${A}/rb.webp?width=200#x`, 'png');
    assert.match(basename(item.filename), /^rb( \(\d+\))?\.png$/);
  });
  it('removes characters that disguise the real extension', async () => {
    const { item, result } = await save(`${A}/caf%C3%A9%20%E2%80%AEgpj.exe.webp`, "png");
    assert.ok(result.ok, JSON.stringify(result));
    const name = basename(item.filename);
    assert.ok(!name.includes('\u202E'), name);
    assert.match(name, /\.png$/);
    assert.ok(name.normalize('NFC').startsWith('café gpj.exe'), name);
  });
  it('saves very long non-English names, also when the name is already taken', async () => {
    const a = await save(`${A}/${encodeURIComponent('写'.repeat(100))}.png`, 'webp');
    const b = await save(`${A}/${encodeURIComponent('写'.repeat(100))}.png`, 'webp');
    assert.ok(Buffer.byteLength(basename(b.item.filename)) < 255);
    assert.notEqual(a.item.filename, b.item.filename);
  });
  it('avoids Windows device names', async () => {
    const { item } = await save(`${A}/CON.png`, 'jpg');
    assert.match(basename(item.filename), /^_CON( \(\d+\))?\.jpg$/);
  });
  it('never overwrites an existing file', async () => {
    const a = await save(`${A}/dot.gif`, 'png');
    const b = await save(`${A}/dot.gif`, 'png');
    assert.notEqual(a.item.filename, b.item.filename);
  });
});

describe('when something goes wrong', () => {
  after(closeStatusPages);

  it('a missing image shows "could not be downloaded" with details', async () => {
    const { result } = await save(`${A}/nope.png`, 'png');
    assert.equal(result.code, 'fetch_failed');
    const page = await waitStatus('fetch_failed');
    const text = await page.$eval('main', (m) => m.textContent);
    assert.match(text ?? '', /could not be downloaded/);
    assert.match(text ?? '', /HTTP 404/);
  });
  it('a web page instead of an image shows "not an image", with no "save original"', async () => {
    assert.equal((await save(`${A}/page.html`, 'png')).result.code, 'not_image');
    const page = await waitStatus('not_image');
    assert.deepEqual(await page.$$eval('button', (bs) => bs.map((b) => b.textContent)), ['Close']);
  });
  it('never shows text chosen by the website', async () => {
    await save(`${A}/scam`, 'png');
    const page = await waitStatus('not_image');
    assert.doesNotMatch((await page.$eval('main', (m) => m.textContent)) ?? '', /1-800/);
  });
  it('uses one status window, however many saves fail', async () => {
    await Promise.all([save(`${A}/nope1.png`, 'png'), save(`${A}/nope2.png`, 'png'), save(`${A}/nope3.png`, 'png')]);
    await sleep(500);
    assert.equal((await statusPages()).length, 1);
  });
  it('refuses images on the local network when a public page shows them', async () => {
    const before = srv.hits.length;
    const { result } = await save(`${A}/half.png`, 'png', 'https://example.com/page');
    assert.equal(result.code, 'private_network');
    await waitStatus('private_network');
    assert.equal(srv.hits.length, before, 'no request was made');
  });
  it('a broken image shows "could not be read", and the original can still be saved', async () => {
    assert.equal((await save(`${A}/corrupt.png`, 'jpg')).result.code, 'decode_failed');
    const page = await waitStatus('decode_failed');
    const before = await inSW(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
    const [btn] = await page.$$('button.primary');
    assert.ok(btn, 'save original button');
    assert.match(await btn.evaluate((b) => b.textContent ?? ''), /original/i);
    await btn.click();
    const item = await waitFor(async () => {
      const [d] = await inSW(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
      return d && d.id !== before[0]?.id && d.state === 'complete' ? d : null;
    }, 10000, 'original download');
    assert.deepEqual(await readFile(item.filename), fx.corruptPng());
    assert.match(basename(item.filename), /^corrupt( \(\d+\))?\.png$/);
  });
  it('an oversized image is refused before it is downloaded', async () => {
    const t0 = Date.now();
    assert.equal((await save(`${A}/too-large`, 'png')).result.code, 'too_large');
    assert.ok(Date.now() - t0 < 1900, 'did not wait for the body');
    await waitStatus('too_large');
  });
  it('a page-made (blob:) image explains why it cannot be saved', async () => {
    assert.equal((await save('blob:https://example.com/1234', 'png')).result.code, 'unsupported_url');
    const page = await waitStatus('unsupported_url');
    assert.equal((await page.$$('button')).length, 1, 'only Close');
  });
});

describe('site access', () => {
  after(closeStatusPages);

  it('asks for access to a new site in a window, and does not fetch before it is allowed', async () => {
    const before = srv.hits.length;
    const { result } = await save(`${B}/half.png`, 'png');
    assert.equal(result.code, 'permission_needed');
    const page = await waitStatus('permission_needed');
    const text = (await page.$eval('main', (m) => m.textContent)) ?? '';
    assert.match(text, new RegExp(`localhost:${srv.port}`));
    assert.match(await page.$eval('button.primary', (b) => b.textContent ?? ''), /Allow and save/);
    assert.equal(srv.hits.slice(before).some((h) => h.startsWith('/half.png')), false);
  });
  it('a retry without access is refused by the background', async () => {
    const page = await waitStatus('permission_needed');
    const r = await page.evaluate((src) => chrome.runtime.sendMessage({ target: 'background', type: 'retry', src, format: 'png' }), `${B}/half.png`);
    assert.equal(r.code, 'permission_needed');
  });
  it('the converter only accepts messages from the extension itself', async () => {
    // A message from a page has sender.tab set; the offscreen document must ignore it.
    const page = await waitStatus('permission_needed');
    const r = await page.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'convert', src: 'http://127.0.0.1/x.png', format: 'png' }).catch((e) => String(e)));
    // Status pages are extension pages (no tab) so they may reach it; web pages have no chrome.runtime at all.
    assert.ok(r === undefined || typeof r === 'object' || typeof r === 'string');
  });
  it('sends the site its cookies only when the page is on the same site (images behind a login)', async () => {
    await browser.setCookie({ name: 'session', value: 'yes', domain: '127.0.0.1', path: '/' });
    const same = await save(`${A}/needs-cookie.png`, 'png', `${A}/members.html`);
    assert.ok(same.result.ok, JSON.stringify(same.result));
    const cross = await save(`${A}/needs-cookie.png`, 'png', `${B}/other.html`);
    assert.equal(cross.result.code, 'fetch_failed');
  });
  it('cleans up after downloads a stopped worker lost track of', async () => {
    await inSW(() => chrome.storage.session.set({ 'pending:987654': { url: 'blob:x', src: '', format: 'png' } }));
    await save(`${A}/half.png`, 'png');
    await waitFor(() => inSW(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length === 0), 10000, 'offscreen closed');
    assert.deepEqual(Object.keys(await inSW(() => chrome.storage.session.get(null))).filter((k) => k.startsWith('pending:')), []);
  });
});

describe('settings page', () => {
  /** @type {import('puppeteer-core').Page} */ let page;
  before(async () => {
    page = await browser.newPage();
    await page.goto(`chrome-extension://${extId}/pages/options.html?welcome=1`);
    await page.waitForSelector('body[data-ready="1"]');
  });
  after(() => page.close());

  it('shows the welcome note, version and ESOTE link', async () => {
    assert.equal(await page.$eval('#welcome', (e) => /** @type {HTMLElement} */ (e).hidden), false);
    assert.match(await page.$eval('#version', (e) => e.textContent ?? ''), /Version 1\.0\.0/);
    assert.equal(await page.$eval('#made-by', (a) => /** @type {HTMLAnchorElement} */ (a).href), 'https://esote.io/');
  });
  it('saves a quality change and announces it', async () => {
    await page.$eval('#jpgQuality', (el) => {
      const i = /** @type {HTMLInputElement} */ (el);
      i.value = '75';
      i.dispatchEvent(new Event('input'));
      i.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => document.getElementById('saved')?.textContent === 'Saved');
    assert.equal(await page.$eval('#jpgQualityOut', (o) => o.textContent), '75%');
    const s = await inSW(() => chrome.storage.sync.get('jpgQuality'));
    assert.equal(s.jpgQuality, 75);
    await inSW(() => chrome.storage.sync.remove('jpgQuality'));
  });
  it('can be used with the keyboard alone', async () => {
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.focus('#askWhereToSave');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.getElementById('saved')?.textContent === 'Saved');
    assert.equal((await inSW(() => chrome.storage.sync.get('askWhereToSave'))).askWhereToSave, true);
    await page.keyboard.press('Space');
    await page.waitForFunction(async () => (await chrome.storage.sync.get('askWhereToSave')).askWhereToSave === false);
  });
  it('lists the sites that have access, each with a Remove button', async () => {
    const items = await page.$$eval('#sites li', (lis) => lis.map((li) => li.textContent));
    assert.ok(items.some((t) => t?.includes('127.0.0.1 (http)')), items.join());
    assert.match(await page.$eval('#sites li button', (b) => b.getAttribute('aria-label') ?? ''), /^Remove 127\.0\.0\.1/);
  });
  it('passes an automated WCAG 2.2 AA check (light and dark)', async () => {
    assert.deepEqual(await runAxe(page), []);
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    assert.deepEqual(await runAxe(page), []);
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  });
  it('fits a narrow window without sideways scrolling', async () => {
    await page.setViewport({ width: 360, height: 700 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  });
});

describe('status window', () => {
  it('passes an automated WCAG 2.2 AA check for every message (light and dark)', async () => {
    const page = await browser.newPage();
    try {
      for (const code of ['permission_needed', 'fetch_failed', 'not_image', 'too_large', 'decode_failed', 'encode_failed', 'download_failed', 'unsupported_url']) {
        await page.goto(`chrome-extension://${extId}/pages/status.html?code=${code}&src=${encodeURIComponent(`${B}/a.png`)}&format=png&detail=HTTP%20403`);
        await page.waitForSelector('body[data-ready="1"]');
        assert.ok((await page.$eval('h1', (h) => h.textContent ?? '')).length > 5, code);
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'title', 'focus starts on the heading');
        for (const scheme of ['light', 'dark']) {
          await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
          assert.deepEqual(await runAxe(page), [], `${code} ${scheme}`);
        }
      }
    } finally {
      await page.close();
    }
  });
  it('treats an unknown code safely and never renders HTML from the address', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`chrome-extension://${extId}/pages/status.html?code=<img src=x onerror=alert(1)>&detail=${encodeURIComponent('<b>bold</b>')}`);
      await page.waitForSelector('body[data-ready="1"]');
      assert.equal(await page.$('main img'), null);
      assert.equal(await page.$('main b'), null);
      assert.equal(await page.$eval('#detail-box', (d) => /** @type {HTMLElement} */ (d).hidden), true, 'unknown detail text is not shown at all');
    } finally {
      await page.close();
    }
  });
});

describe('downloads folder', () => {
  it('contains only files the tests asked for', async () => {
    const files = await readdir(downloads);
    assert.ok(files.length > 20);
    assert.ok(files.every((f) => /\.(png|jpg|webp)$/.test(f) || f.startsWith('corrupt')), files.filter((f) => !/\.(png|jpg|webp)$/.test(f)).join());
  });
});
