// Renders the extension icons from SVG with the local Chrome. Run: npm run icons
import { writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { chromePath } from '../test/e2e/chrome-path.mjs';

// Full icon: navy tile, a white picture (hill and sun), and an orange "save" arrow badge.
// CWS asks for 96x96 artwork inside a 128x128 canvas, so the large icon keeps 16 px of padding.
const full = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${96 + 2 * pad} ${96 + 2 * pad}">
  <rect x="0" y="0" width="96" height="96" rx="14" fill="#13294B"/>
  <rect x="14" y="18" width="56" height="46" rx="4" fill="none" stroke="#FFFFFF" stroke-width="6"/>
  <circle cx="54" cy="33" r="6" fill="#FFFFFF"/>
  <path d="M17 61 L34 42 L46 54 L53 48 L67 61 Z" fill="#FFFFFF"/>
  <circle cx="70" cy="70" r="21" fill="#C2410C" stroke="#13294B" stroke-width="4"/>
  <path d="M70 58 V78 M61 70 L70 79 L79 70" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
// Small icon: fewer details so it stays legible at 16 and 32 px.
const small = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect x="0" y="0" width="32" height="32" rx="5" fill="#13294B"/>
  <path d="M5 23 L12 14 L17 19 L20 16 L27 23 Z" fill="#FFFFFF"/>
  <circle cx="21" cy="9" r="3" fill="#FFFFFF"/>
  <rect x="3.5" y="4.5" width="25" height="22" rx="2" fill="none" stroke="#FFFFFF" stroke-width="2.5"/>
</svg>`;

const targets = [
  { size: 16, svg: small },
  { size: 32, svg: small },
  { size: 48, svg: full(0) },
  { size: 128, svg: full(16) },
];

const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  for (const { size, svg } of targets) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    await writeFile(new URL(`../extension/icons/icon-${size}.png`, import.meta.url), png);
  }
  // Store promo tile source, 440x280.
  await page.setViewport({ width: 440, height: 280, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;width:440px;height:280px;background:#13294B;display:flex;align-items:center;gap:24px;padding:0 36px;box-sizing:border-box;font-family:system-ui,sans-serif;color:#fff">
    ${full(0).replace('<svg ', '<svg width="120" height="120" ')}
    <div><div style="font-size:15px;letter-spacing:.12em;font-weight:600">ESOT<span style="position:relative;display:inline-block">E<span style="position:absolute;left:.18em;width:.36em;top:-.06em;height:.14em;background:#E8590C;transform:rotate(-35deg);transform-origin:left bottom"></span></span></div>
    <div style="font-size:30px;font-weight:600;line-height:1.1;margin-top:6px">Image Saver</div>
    <div style="font-size:16px;margin-top:10px;color:#D3DBE8">Save any image as<br>PNG, JPG or WebP</div></div></body></html>`);
  await writeFile(new URL('../store/promo-440x280.png', import.meta.url), await page.screenshot({ clip: { x: 0, y: 0, width: 440, height: 280 } }));
} finally {
  await browser.close();
}
console.log('icons written');
