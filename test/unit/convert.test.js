import { describe, expect, it } from 'vitest';
import { MAX_BYTES, MAX_PIXELS, MAX_SIDE, SVG_DEFAULT_SIZE, checkDimensions, credentialsFor, fetchImage, headerSize, isPrivateHost, readLimited, sniffImageType, svgIntrinsicSize } from '../../extension/src/lib/convert.js';
import { ConvertError } from '../../extension/src/lib/errors.js';

const bytes = (/** @type {number[]} */ ...a) => new Uint8Array([...a, ...new Array(16).fill(0)]);
const text = (/** @type {string} */ s) => new TextEncoder().encode(s);
// PNG signature + IHDR declaring 40x20.
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 20);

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
    // A long licence comment before the root element (audit finding: over 2 KB used to fail).
    expect(sniffImageType(text(`<?xml version="1.0"?><!-- ${'licence '.repeat(1000)} --><svg>`))).toBe('svg');
    expect(sniffImageType(text('<!-- never closed <svg>'))).toBe('unknown');
    expect(sniffImageType(text('<?xml version="1.0"?><html><svg>'))).toBe('unknown');
    expect(sniffImageType(text('<svgfoo>'))).toBe('unknown');
    expect(sniffImageType(text('<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [\n<!ENTITY ns_svg "http://www.w3.org/2000/svg">\n<!ENTITY ns_x "y">\n]>\n<svg>'))).toBe('svg');
    expect(sniffImageType(text('<!DOCTYPE svg [ <!ENTITY a "b"> <svg>'))).toBe('unknown');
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
  it('sends no cookies unless asked, follows redirects and uses the normal cache', async () => {
    /** @type {RequestInit[]} */
    const seen = [];
    const f = /** @type {typeof fetch} */ (async (_u, init) => { seen.push(/** @type {RequestInit} */ (init)); return new Response(PNG); });
    await fetchImage('https://ex.com/a', { fetch: f });
    await fetchImage('https://ex.com/a', { fetch: f, credentials: 'include' });
    expect(seen[0]).toMatchObject({ credentials: 'omit', redirect: 'follow', cache: 'default' });
    expect(seen[1].credentials).toBe('include');
    expect(seen[0].signal).toBeInstanceOf(AbortSignal);
  });
  it('never follows a redirect with cookies: it fetches again without them', async () => {
    /** @type {string[]} */
    const tries = [];
    const f = /** @type {typeof fetch} */ (async (_u, init) => {
      tries.push(`${init?.credentials}/${init?.redirect}`);
      if (init?.redirect === 'manual') return /** @type {any} */ ({ type: 'opaqueredirect', ok: false, status: 0 });
      return new Response(PNG);
    });
    expect((await fetchImage('https://ex.com/a', { fetch: f, credentials: 'include' })).type).toBe('png');
    expect(tries).toEqual(['include/manual', 'omit/follow']);
  });
  it('retries without cookies when the request with cookies fails', async () => {
    /** @type {string[]} */
    const tries = [];
    const f = /** @type {typeof fetch} */ (async (_u, init) => {
      tries.push(String(init?.credentials));
      if (init?.credentials === 'include') throw new TypeError('Failed to fetch');
      return new Response(PNG);
    });
    expect((await fetchImage('https://ex.com/a', { fetch: f, credentials: 'include' })).type).toBe('png');
    expect(tries).toEqual(['include', 'omit']);
  });
  it('refuses a public image that redirected onto the local network', async () => {
    const redirected = (/** @type {string} */ url) => /** @type {typeof fetch} */ (async () => {
      const r = new Response(PNG);
      Object.defineProperty(r, 'url', { value: url });
      return r;
    });
    await expectCode(fetchImage('https://ex.com/a', { fetch: redirected('http://192.168.1.1/admin') }), 'private_network');
    expect((await fetchImage('https://ex.com/a', { fetch: redirected('http://192.168.1.1/x'), allowPrivate: true })).type).toBe('png');
    expect((await fetchImage('https://ex.com/a', { fetch: redirected('https://cdn.ex.com/x') })).type).toBe('png');
    expect((await fetchImage('https://ex.com/a', { fetch: redirected('not a url') })).type).toBe('png');
  });
  it('gives up after the timeout', async () => {
    const f = /** @type {typeof fetch} */ ((_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const p = fetchImage('https://ex.com/a', { fetch: f, timeoutMs: 50 });
    await expectCode(p, 'fetch_failed');
    await p.catch((e) => expect(e.detail).toBe('timeout'));
  });
  it('refuses images whose header declares too many pixels, before decoding', async () => {
    const bomb = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x40, 0, 0, 0, 0x40, 0);
    const p = fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response(bomb)) });
    await expectCode(p, 'too_large');
    await p.catch((e) => expect(e.sourceType).toBe('png'));
  });
  it('reports HTTP errors as fetch_failed with the status', async () => {
    const p = fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response('no', { status: 403 })) });
    await expectCode(p, 'fetch_failed');
    await p.catch((e) => expect(e.detail).toBe('HTTP 403'));
  });
  it('reports network errors as fetch_failed', async () => {
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => { throw new TypeError('Failed to fetch'); }) }), 'fetch_failed');
    await expectCode(fetchImage('https://ex.com/a', { fetch: fetchReturning(() => { throw 'weird'; }) }), 'fetch_failed');
    const p = fetchImage('https://ex.com/a', { fetch: fetchReturning(() => { throw new TypeError('secret server text'); }) });
    await p.catch((e) => expect(e.detail).toBe('network'));
  });
  it('never passes server text (like Content-Type) into error details', async () => {
    const p = fetchImage('https://ex.com/a', { fetch: fetchReturning(() => new Response('<html>', { headers: { 'content-type': 'Call 1-800-SCAM' } })) });
    await p.catch((e) => expect(e.detail).toBe(''));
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
  it('sizes SVGs from their own width/height, else from the viewBox shape', () => {
    expect(svgIntrinsicSize({ width: '120', height: '60' }, 300, 150)).toEqual({ width: 120, height: 60 });
    expect(svgIntrinsicSize({ width: '1in', height: '72pt' }, 0, 0)).toEqual({ width: 96, height: 96 });
    expect(svgIntrinsicSize({ viewBox: '0 0 24 24' }, 300, 150)).toEqual({ width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE });
    expect(svgIntrinsicSize({ viewBox: '0 0 200 100' }, 300, 150)).toEqual({ width: 1024, height: 512 });
    expect(svgIntrinsicSize({ viewBox: '0,0,100,200' }, 300, 150)).toEqual({ width: 512, height: 1024 });
    expect(svgIntrinsicSize({ width: '50', viewBox: '0 0 200 100' }, 0, 0)).toEqual({ width: 50, height: 25 });
    expect(svgIntrinsicSize({ height: '50', viewBox: '0 0 200 100' }, 0, 0)).toEqual({ width: 100, height: 50 });
    expect(svgIntrinsicSize({ width: '100%', height: '100%', viewBox: '0 0 10 5' }, 0, 0)).toEqual({ width: 1024, height: 512 });
    expect(svgIntrinsicSize({ width: '40' }, 0, 0)).toEqual({ width: 40, height: 40 });
    expect(svgIntrinsicSize({ height: '40' }, 0, 0)).toEqual({ width: 40, height: 40 });
    expect(svgIntrinsicSize({ viewBox: 'junk' }, 300, 150)).toEqual({ width: 300, height: 150 });
    expect(svgIntrinsicSize({}, 0, 0)).toEqual({ width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE });
  });
});

describe('headerSize', () => {
  it('reads sizes from PNG, GIF, BMP, WebP (3 kinds) and JPEG headers', () => {
    expect(headerSize(PNG, 'png')).toEqual({ width: 40, height: 20 });
    expect(headerSize(text('GIF89a\x05\x00\x03\x00....'), 'gif')).toEqual({ width: 5, height: 3 });
    const bmp = new Uint8Array(30); bmp.set([0x42, 0x4d]); new DataView(bmp.buffer).setInt32(18, 7, true); new DataView(bmp.buffer).setInt32(22, -9, true);
    expect(headerSize(bmp, 'bmp')).toEqual({ width: 7, height: 9 });
    const vp8 = new Uint8Array(32); vp8.set(text('RIFF\0\0\0\0WEBPVP8 ')); new DataView(vp8.buffer).setUint16(26, 640, true); new DataView(vp8.buffer).setUint16(28, 480, true);
    expect(headerSize(vp8, 'webp')).toEqual({ width: 640, height: 480 });
    const vp8x = new Uint8Array(32); vp8x.set(text('RIFF\0\0\0\0WEBPVP8X')); vp8x.set([0x7f, 0x02, 0x00], 24); vp8x.set([0xdf, 0x01, 0x00], 27);
    expect(headerSize(vp8x, 'webp')).toEqual({ width: 640, height: 480 });
    // VP8L: 14-bit width-1 and height-1 packed from byte 21.
    const w = 99, h = 49, bits = (w) | (h << 14);
    const vp8l = new Uint8Array(32); vp8l.set(text('RIFF\0\0\0\0WEBPVP8L')); vp8l[20] = 0x2f; vp8l.set([bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff], 21);
    expect(headerSize(vp8l, 'webp')).toEqual({ width: 100, height: 50 });
    const other = new Uint8Array(32); other.set(text('RIFF\0\0\0\0WEBPABCD'));
    expect(headerSize(other, 'webp')).toBeNull();
    // JPEG: SOI, APP0 (length 16), a fill byte, SOF0 with height 300 and width 400.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xff, 0xc0, 0, 17, 8, 0x01, 0x2c, 0x01, 0x90, 3, 0, 0, 0, 0, 0, 0]);
    expect(headerSize(jpeg, 'jpeg')).toEqual({ width: 400, height: 300 });
    expect(headerSize(new Uint8Array([0xff, 0xd8, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'jpeg')).toBeNull();
    expect(headerSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'jpeg')).toBeNull();
    expect(headerSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd0, 0xff, 0xc2, 0, 17, 8, 0, 10, 0, 20, 3, 0, 0, 0]), 'jpeg')).toEqual({ width: 20, height: 10 });
    expect(headerSize(PNG, 'svg')).toBeNull();
    // AVIF: 'ispe' box with width 5000 and height 4000.
    const avif = new Uint8Array(64); avif.set(text('\0\0\0\x1cftypavif'), 0); avif.set(text('ispe'), 30); new DataView(avif.buffer).setUint32(38, 5000); new DataView(avif.buffer).setUint32(42, 4000);
    expect(headerSize(avif, 'avif')).toEqual({ width: 5000, height: 4000 });
    expect(headerSize(new Uint8Array(64), 'avif')).toBeNull();
    // ICO: two entries, 16x16 and "0" (=256); and one entry that holds a PNG declaring 30000x30000.
    const ico = new Uint8Array(38); ico.set([0, 0, 1, 0, 2, 0]); ico[6] = 16; ico[7] = 16; ico[22] = 0; ico[23] = 0;
    expect(headerSize(ico, 'ico')).toEqual({ width: 256, height: 256 });
    const png = new Uint8Array(PNG); new DataView(png.buffer).setUint32(16, 30000); new DataView(png.buffer).setUint32(20, 30000);
    const ico2 = new Uint8Array(22 + png.length); ico2.set([0, 0, 1, 0, 1, 0]); new DataView(ico2.buffer).setUint32(18, 22, true); ico2.set(png, 22);
    expect(headerSize(ico2, 'ico')).toEqual({ width: 30000, height: 30000 });
    expect(headerSize(new Uint8Array([0, 0, 1, 0, 0, 0, ...new Array(20).fill(0)]), 'ico')).toBeNull();
  });
});

describe('isPrivateHost', () => {
  it('recognises loopback, private, link-local and local names', () => {
    for (const h of ['localhost.', 'foo.localhost.', 'router.local.', '[::ffff:0:0]', '[::ffff:6440:1]', '[::7f00:1]', '64:ff9b::a00:1', '::ffff:10.0.0.1', 'fec0::1', 'localhost', 'app.localhost', 'printer.local', '127.0.0.1', '127.5.5.5', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '[::1]', '::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
      expect(isPrivateHost(h), h).toBe(true);
    }
  });
  it('treats public hosts as public', () => {
    for (const h of ['example.com', 'example.com.', '8.8.8.8', '172.32.0.1', '192.169.0.1', '11.0.0.1', '2606:4700::1111', 'local.example.com', '::ffff:a000:1', '[::ffff:808:808]']) {
      expect(isPrivateHost(h), h).toBe(false);
    }
  });
});

describe('credentialsFor', () => {
  it('sends cookies only for images on the same host and scheme as the page', () => {
    expect(credentialsFor('https://ex.com/a.png', 'https://ex.com/page')).toBe('include');
    expect(credentialsFor('https://ex.com:8443/a.png', 'https://ex.com/page')).toBe('include');
    expect(credentialsFor('https://cdn.ex.com/a.png', 'https://ex.com/page')).toBe('omit');
    expect(credentialsFor('http://ex.com/a.png', 'https://ex.com/page')).toBe('omit');
    expect(credentialsFor('https://bank.com/transfer', 'https://evil.com/')).toBe('omit');
    expect(credentialsFor('https://ex.com/a.png', undefined)).toBe('omit');
    expect(credentialsFor('https://ex.com/a.png', '')).toBe('omit');
  });
});
