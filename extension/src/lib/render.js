// Decoding and encoding, which need a browser (canvas, createImageBitmap, <img> for SVG).
// Runs in the offscreen document. Tested in real Chrome by test/e2e, not by the Node unit tests.

import { checkDimensions, fetchImage, svgIntrinsicSize } from './convert.js';
import { ConvertError } from './errors.js';
import { FORMATS } from './formats.js';

/** @typedef {import('./convert.js').SniffedType} SniffedType */

/**
 * Decodes image bytes into something drawable. Needs a DOM for SVG (the offscreen document).
 * @param {Uint8Array} bytes
 * @param {SniffedType} type
 * @returns {Promise<{source: CanvasImageSource, width: number, height: number, release: () => void}>}
 */
export async function decodeImage(bytes, type) {
  if (type === 'svg') {
    const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: 'image/svg+xml' }));
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new ConvertError('decode_failed', 'svg', 'svg');
    }
    // Chrome reports 300x150 for an SVG with no width/height; size it from its viewBox instead.
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml');
    const root = doc.documentElement;
    const { width, height } = svgIntrinsicSize(
      root?.localName === 'svg' ? { width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox') } : {},
      img.naturalWidth,
      img.naturalHeight,
    );
    try {
      checkDimensions(width, height, 'svg');
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return { source: img, width, height, release: () => URL.revokeObjectURL(url) };
  }
  /** @type {ImageBitmap} */
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([/** @type {BlobPart} */ (bytes)]), { imageOrientation: 'from-image' });
  } catch (e) {
    throw new ConvertError('decode_failed', type, type);
  }
  try {
    checkDimensions(bitmap.width, bitmap.height, type);
  } catch (e) {
    bitmap.close();
    throw e;
  }
  return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
}

/**
 * Draws the image and encodes it. JPG has no transparency, so it gets a white background.
 * @param {{source: CanvasImageSource, width: number, height: number}} image
 * @param {import('./formats.js').FormatId} format
 * @param {number | undefined} quality 0–1 for JPG/WebP
 * @returns {Promise<Blob>}
 */
export async function encodeImage(image, format, quality) {
  const { mime } = FORMATS[format];
  let canvas;
  try {
    canvas = new OffscreenCanvas(image.width, image.height);
  } catch (e) {
    throw new ConvertError('too_large', 'canvas allocation');
  }
  const ctx = canvas.getContext('2d', { alpha: format !== 'jpg' });
  if (!ctx) throw new ConvertError('too_large', 'no 2d context');
  if (format === 'jpg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, image.width, image.height);
  }
  ctx.drawImage(image.source, 0, 0, image.width, image.height);
  /** @type {Blob} */
  let blob;
  try {
    blob = await canvas.convertToBlob(quality === undefined ? { type: mime } : { type: mime, quality });
  } catch (e) {
    throw new ConvertError('encode_failed', e instanceof Error ? e.message : String(e));
  }
  // Chrome silently falls back to PNG for a type it cannot encode; never save a mislabelled file.
  if (blob.type !== mime || blob.size === 0) throw new ConvertError('encode_failed', `got ${blob.type}`);
  return blob;
}

/**
 * The whole pipeline: fetch, decode, encode.
 * @param {string} src
 * @param {import('./formats.js').FormatId} format
 * @param {number | undefined} quality
 * @param {RequestCredentials} [credentials]
 * @param {boolean} [allowPrivate] the page itself is on the local network
 * @returns {Promise<{blob: Blob, width: number, height: number, sourceType: SniffedType}>}
 */
export async function convertImage(src, format, quality, credentials = 'omit', allowPrivate = false) {
  const { bytes, type } = await fetchImage(src, { credentials, allowPrivate });
  const image = await decodeImage(bytes, type);
  try {
    let blob;
    try {
      blob = await encodeImage(image, format, quality);
    } catch (e) {
      if (e instanceof ConvertError && !e.sourceType) e.sourceType = type;
      throw e;
    }
    return { blob, width: image.width, height: image.height, sourceType: type };
  } finally {
    image.release();
  }
}
