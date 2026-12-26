// Makes the 1280x800 Chrome Web Store screenshots from the real extension pages.
// Screenshot 1 draws the right-click menu in HTML, because headless Chrome cannot capture
// its native menu; the menu text matches what the extension adds.
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromePath } from '../test/e2e/chrome-path.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'esote-shots-'));
const ext = join(tmp, 'ext');
await cp(join(ROOT, 'extension'), ext, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: chromePath(), headless: true, enableExtensions: true, userDataDir: join(tmp, 'p'),
  env: { ...process.env, LANG: 'C.UTF-8' },
  args: ['--no-sandbox', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--lang=en-US'],
});
const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
const id = new URL(target.url()).host;
const out = (/** @type {string} */ n) => join(ROOT, 'store', n);

const frame = (/** @type {string} */ caption, /** @type {string} */ inner) => `<!doctype html><html><body style="margin:0;width:1280px;height:800px;background:#13294B;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;box-sizing:border-box;padding:44px 60px">
<div style="color:#fff;font-size:34px;font-weight:600;margin-bottom:30px;text-align:center">${caption}</div>${inner}</body></html>`;

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  // 1. The menu.
  const menuItem = (t, extra = '') => `<div style="padding:6px 28px 6px 16px;font-size:14px;${extra}">${t}</div>`;
  await page.setContent(frame('Right-click an image. Choose PNG, JPG or WebP.', `
  <div style="position:relative;width:1060px;height:600px;background:#fff;box-shadow:0 10px 40px rgba(0,0,0,.35)">
    <div style="height:38px;background:#eef0f3;border-bottom:1px solid #d7d9dc;display:flex;align-items:center;padding:0 14px;gap:8px">
      <span style="width:12px;height:12px;border-radius:50%;background:#d7d9dc"></span><span style="width:12px;height:12px;border-radius:50%;background:#d7d9dc"></span><span style="width:12px;height:12px;border-radius:50%;background:#d7d9dc"></span>
      <span style="margin-left:14px;flex:1;height:24px;background:#fff;border-radius:12px;font-size:13px;color:#4f545b;display:flex;align-items:center;padding:0 12px">example.com/photos/lake.webp</span></div>
    <div style="padding:34px 40px">
      <svg width="560" height="380" viewBox="0 0 560 380" role="img" aria-label="Photo">
        <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7b267"/><stop offset="1" stop-color="#f4845f"/></linearGradient></defs>
        <rect width="560" height="380" fill="url(#s)"/><circle cx="400" cy="120" r="46" fill="#fde68a"/>
        <path d="M0 260 L120 150 L210 230 L300 140 L420 250 L560 170 V380 H0Z" fill="#13294B"/>
        <rect y="300" width="560" height="80" fill="#1e3a8a" opacity=".85"/></svg>
    </div>
    <div style="position:absolute;left:420px;top:250px;width:300px;background:#fff;border:1px solid #c8cbd0;box-shadow:0 6px 18px rgba(0,0,0,.2);padding:6px 0;color:#16181a">
      ${menuItem('Open image in new tab')}${menuItem('Save image as…')}${menuItem('Copy image')}${menuItem('Copy image address')}
      <div style="border-top:1px solid #e3e5e8;margin:6px 0"></div>
      <div style="padding:6px 16px;font-size:14px;display:flex;align-items:center;gap:8px;background:#e8eefb"><img src="data:image/png;base64,${(await readFile(join(ROOT, 'extension/icons/icon-32.png'))).toString('base64')}" width="16" height="16" alt="">Save image as PNG, JPG or WebP<span style="margin-left:auto">▸</span></div>
    </div>
    <div style="position:absolute;left:722px;top:410px;width:150px;background:#fff;border:1px solid #c8cbd0;box-shadow:0 6px 18px rgba(0,0,0,.2);padding:6px 0;color:#16181a">
      ${menuItem('PNG', 'background:#e8eefb')}${menuItem('JPG')}${menuItem('WebP')}
    </div>
  </div>`));
  await page.screenshot({ path: out('screenshot-1-menu.png') });

  // 2. Settings page (real page, in a frame).
  const opts = await browser.newPage();
  await opts.setViewport({ width: 1200, height: 1400 });
  await opts.goto(`chrome-extension://${id}/pages/options.html?welcome=1`);
  await opts.waitForSelector('body[data-ready="1"]');
  // Let the 3D scene finish its entry animation so the picture shows its resting pose.
  await opts.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)));
  await new Promise((r) => setTimeout(r, 300));
  // 1200x679 keeps the 1060x600 frame's shape and shows the top of the settings below the welcome.
  const optsPng = Buffer.from(await opts.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 679 } })).toString('base64');
  await page.setContent(frame('No tracking. Never reads your pages. You choose the quality.', `<img alt="" src="data:image/png;base64,${optsPng}" style="width:1060px;height:600px;box-shadow:0 10px 40px rgba(0,0,0,.35)">`));
  await page.bringToFront();
  await page.screenshot({ path: out('screenshot-2-settings.png') });

  // 3. Help when a save is not possible (the real status window).
  const st = await browser.newPage();
  await st.setViewport({ width: 500, height: 290, deviceScaleFactor: 1.5 });
  await st.goto(`chrome-extension://${id}/pages/status.html?code=decode_failed&format=png&type=png&src=${encodeURIComponent('https://images.example.com/scan.png')}`);
  await st.waitForSelector('body[data-ready="1"]');
  const stPng = Buffer.from(await st.screenshot()).toString('base64');
  await page.setContent(frame('If an image can’t be converted, it tells you why and what to do.', `<img alt="" src="data:image/png;base64,${stPng}" style="width:750px;height:435px;margin-top:40px;box-shadow:0 10px 40px rgba(0,0,0,.35)">`));
  await page.bringToFront();
  await page.screenshot({ path: out('screenshot-3-help.png') });
} finally {
  await browser.close();
  await rm(tmp, { recursive: true, force: true });
}
console.log('screenshots written');
