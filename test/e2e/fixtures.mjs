// Test images, built from scratch so every byte is known. Formats Node can't encode easily
// (JPEG, WebP) are produced by Chrome itself in setup.
import { deflateSync } from 'node:zlib';

function crc32(/** @type {Buffer} */ buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(/** @type {string} */ type, /** @type {Buffer} */ data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** RGBA PNG: left half opaque red, right half fully transparent. */
export function pngHalfTransparent(width = 40, height = 20, extraChunks = []) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 4;
      if (x < width / 2) { raw[i] = 255; raw[i + 1] = 0; raw[i + 2] = 0; raw[i + 3] = 255; }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extraChunks,
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG carrying a text chunk with fake GPS data, to prove metadata is dropped. */
export function pngWithMetadata() {
  return pngHalfTransparent(40, 20, [chunk('tEXt', Buffer.from('Comment\0GPS 43.6532N 79.3832W SECRET-METADATA', 'latin1'))]);
}

/** Valid PNG signature and header, broken image data. */
export function corruptPng() {
  const good = pngHalfTransparent();
  const bad = Buffer.from(good);
  bad.fill(0x42, 40, bad.length - 12);
  return bad;
}

/** 4x3 24-bit BMP, all blue. */
export function bmpBlue(width = 4, height = 3) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + rowSize * height;
  const b = Buffer.alloc(size);
  b.write('BM', 0, 'ascii'); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22);
  b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(rowSize * height, 34);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = 54 + y * rowSize + x * 3; b[i] = 255; b[i + 1] = 0; b[i + 2] = 0; }
  return b;
}

/** 1x1 GIF (white). */
export const gif1x1 = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

export const svgSized = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><rect width="60" height="60" fill="#00ff00"/></svg>';
export const svgUnsized = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#0000ff"/></svg>';
// An SVG that tries to run script and load a remote resource. Loaded as an image, neither may happen.
export const svgHostile = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>fetch("/beacon?from=svg-script")</script><image href="/beacon?from=svg-image" width="10" height="10"/><rect width="10" height="10" fill="red"/></svg>';

/**
 * Inserts an EXIF APP1 segment with Orientation=6 (rotate 90° clockwise) and a GPS-like
 * marker string into a JPEG produced by Chrome.
 * @param {Buffer} jpeg
 */
export function addExifOrientation6(jpeg) {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(6, 18);
  tiff.writeUInt32LE(0, 22);
  const marker = Buffer.from('SECRET-METADATA', 'ascii');
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff, marker]);
  const seg = Buffer.alloc(4);
  seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), seg, payload, jpeg.subarray(2)]);
}

/** ICO file holding one PNG image (the format modern favicons use). */
export function icoWithPng(png = pngHalfTransparent(32, 32)) {
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
  header[6] = 32; header[7] = 32; header[8] = 0; header[9] = 0;
  header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

/** 40x20 AVIF, made with sharp (libavif), since browsers cannot encode AVIF. */
export async function avifRed() {
  const { default: sharp } = await import('sharp');
  return sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).avif().toBuffer();
}

/** A PNG with a valid header declaring a huge size, and almost no data (a "pixel bomb"). */
export function pngHeaderOnly(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(1024))), chunk('IEND', Buffer.alloc(0))]);
}
