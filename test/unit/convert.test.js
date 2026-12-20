import { describe, expect, it } from 'vitest';
import { MAX_BYTES, MAX_PIXELS, MAX_SIDE, SVG_DEFAULT_SIZE, checkDimensions, fetchImage, readLimited, sniffImageType, svgSize } from '../../extension/src/lib/convert.js';
import { ConvertError } from '../../extension/src/lib/errors.js';

const bytes = (/** @type {number[]} */ ...a) => new Uint8Array([...a, ...new Array(16).fill(0)]);
const text = (/** @type {string} */ s) => new TextEncoder().encode(s);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** @param {Promise<unknown>} p @param {string} code */
async function expectCode(p, code) {
  await expect(p).rejects.toBeInstanceOf(ConvertError);
  await p.catch((e) => expect(e.code).toBe(code));
}

describe('sniffImageType', () => {
  it('detects common raster formats by magic bytes', () => {
    expect(sniffImageType(PNG)).toBe('png');
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(sniffImageType(text('GIF89a.....'))).toBe('gif');
    expect(sniffImageType(text('GIF87a.....'))).toBe('gif');
    expect(sniffImageType(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImageType(text('BM......'))).toBe('bmp');
    expect(sniffImageType(bytes(0, 0, 1, 0, 1, 0))).toBe('ico');
    expect(sniffImageType(bytes(0, 0, 2, 0, 1, 0))).toBe('ico');
    expect(sniffImageType(text('\0\0\0\x1cftypavif'))).toBe('avif');
    expect(sniffImageType(text('\0\0\0\x1cftypavis'))).toBe('avif');
    expect(sniffImageType(bytes(0x49, 0x49, 0x2a, 0))).toBe('tiff');
    expect(sniffImageType(bytes(0x4d, 0x4d, 0, 0x2a))).toBe('tiff');
  });
  it('detects SVG with or without prolog, comments, doctype or BOM', () => {
    expect(sniffImageType(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
    expect(sniffImageType(text('\uFEFF<?xml version="1.0"?>\n<!-- made by x -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg>'))).toBe('svg');
    expect(sniffImageType(text('  \n<svg\nwidth="1">'))).toBe('svg');
  });
  it('does not mistake HTML, JSON or text for images', () => {
    expect(sniffImageType(text('<!doctype html><html><body><svg></svg>'))).toBe('unknown');
    expect(sniffImageType(text('{"svg": true}'))).toBe('unknown');
    expect(sniffImageType(text('<svgx>'))).toBe('unknown');
    expect(sniffImageType(new Uint8Array(0))).toBe('unknown');
    expect(sniffImageType(text('RIFF\0\0\0\0WAVEfmt '))).toBe('unknown');
  });
});

describe('readLimited', () => {
  it('reads a whole small body', async () => {
    const out = await readLimited(new Response(PNG));
    expect(Array.from(out)).toEqual(Array.from(PNG));
  });
  it('refuses early when Content-Length is over the limit', async () => {
    const r = new Response('x', { headers: { 'content-length': String(MAX_BYTES + 1) } });
    await expectCode(readLimited(r), 'too_large');
  });
  it('stops a stream that goes over the limit even without Content-Length', async () => {
    let pulls = 0;
    const stream = new ReadableStream({
      pull(c) {
        pulls++;
        c.enqueue(new Uint8Array(400));
        if (pulls > 1000) c.close();
      },
    });
    await expectCode(readLimited(new Response(stream), 1000), 'too_large');
    expect(pulls).toBeLessThan(10);
  });
  it('handles a response with no body stream', async () => {
    const fake = /** @type {any} */ ({ headers: new Headers(), body: null, arrayBuffer: async () => new Uint8Array(5).buffer });
    expect((await readLimited(fake)).byteLength).toBe(5);
    const big = /** @type {any} */ ({ headers: new Headers(), body: null, arrayBuffer: async () => new Uint8Array(20).buffer });
    await expectCode(readLimited(big, 10), 'too_large');
  });
});

describe('fetchImage', () => {
  const fetchReturning = (/** @type {() => Response | Promise<Response>} */ f) => /** @type {typeof fetch} */ (async () => f());

  it('returns bytes and type for an image, even with a wrong Content-Type', async () => {
    const r = await fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response(PNG, { headers: { 'content-type': 'application/octet-stream' } })) });
    expect(r.type).toBe('png');
  });
  it('sends the site its own cookies and follows redirects', async () => {
    /** @type {RequestInit | undefined} */
    let seen;
    await fetchImage('https://ex.com/a', { fetch: /** @type {typeof fetch} */ (async (_u, init) => { seen = init; return new Response(PNG); }) });
    expect(seen).toMatchObject({ credentials: 'include', redirect: 'follow' });
  });
  it('reports HTTP errors as fetch_failed with the status', async () => {
    const p = fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response('no', { status: 403 })) });
    await expectCode(p, 'fetch_failed');
    await p.catch((e) => expect(e.detail).toBe('HTTP 403'));
  });
  it('reports network errors as fetch_failed', async () => {
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => { throw new TypeError('Failed to fetch'); }) }), 'fetch_failed');
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => { throw 'weird'; }) }), 'fetch_failed');
  });
  it('reports web pages and empty files as not_image', async () => {
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response('<html>hi</html>', { headers: { 'content-type': 'text/html' } })) }), 'not_image');
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response('')) }), 'not_image');
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response(new Uint8Array([1, 2, 3]))) }), 'not_image');
  });
});

describe('size checks', () => {
  it('accepts normal sizes and the exact limits', () => {
    expect(() => checkDimensions(1, 1)).not.toThrow();
    expect(() => checkDimensions(MAX_SIDE, MAX_PIXELS / MAX_SIDE)).not.toThrow();
  });
  it('refuses zero, negative, NaN and oversized images', () => {
    for (const [w, h, code] of [[0, 10, 'decode_failed'], [-1, 10, 'decode_failed'], [NaN, 10, 'decode_failed'], [MAX_SIDE + 1, 1, 'too_large'], [1, MAX_SIDE + 1, 'too_large'], [MAX_SIDE, MAX_SIDE, 'too_large']]) {
      try {
        checkDimensions(/** @type {number} */ (w), /** @type {number} */ (h));
        expect.unreachable();
      } catch (e) {
        expect(/** @type {ConvertError} */ (e).code).toBe(code);
      }
    }
  });
  it('gives SVGs without a size a sensible one', () => {
    expect(svgSize(300, 150)).toEqual({ width: 300, height: 150 });
    expect(svgSize(300, 0)).toEqual({ width: 300, height: 300 });
    expect(svgSize(0, 200)).toEqual({ width: 200, height: 200 });
    expect(svgSize(0, 0)).toEqual({ width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE });
  });
});
