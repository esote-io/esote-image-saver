import { describe, expect, it } from 'vitest';
import { MAX_BASE_BYTES, MAX_BASE_LENGTH, asciiFilename, baseNameFromUrl, buildFilename, originalFilename, sanitizeBaseName } from '../../extension/src/lib/filename.js';

describe('baseNameFromUrl', () => {
  it('takes the last path segment without query or hash', () => {
    expect(baseNameFromUrl('https://ex.com/a/b/photo.webp?w=200#x')).toBe('photo.webp');
  });
  it('decodes percent-encoding, and tolerates bad encoding', () => {
    expect(baseNameFromUrl('https://ex.com/caf%C3%A9%20au%20lait.jpg')).toBe('café au lait.jpg');
    expect(baseNameFromUrl('https://ex.com/bad%E0%A4%A.png')).toBe('bad%E0%A4%A.png');
  });
  it('returns empty for root paths, data URLs and junk', () => {
    expect(baseNameFromUrl('https://ex.com/')).toBe('');
    expect(baseNameFromUrl('data:image/png;base64,AAAA')).toBe('');
    expect(baseNameFromUrl('not a url')).toBe('');
  });
});

describe('sanitizeBaseName', () => {
  it('strips the old image extension', () => {
    expect(sanitizeBaseName('sunset.webp')).toBe('sunset');
    expect(sanitizeBaseName('IMG_001.JPEG')).toBe('IMG_001');
    expect(sanitizeBaseName('image.php')).toBe('image');
    expect(sanitizeBaseName('archive.tar')).toBe('archive.tar');
  });
  it('replaces characters that Windows, macOS or Chrome reject', () => {
    expect(sanitizeBaseName('a<b>c:d"e/f\\g|h?i*j~k')).toBe('a_b_c_d_e_f_g_h_i_j_k');
    expect(sanitizeBaseName('tab\there\nnew')).toBe('tab_here_new');
  });
  it('removes bidi and zero-width characters that could disguise the extension', () => {
    expect(sanitizeBaseName('photo\u202Egpj.exe')).toBe('photogpj.exe');
    expect(sanitizeBaseName('a\u200Bb\uFEFFc\u2066d')).toBe('abcd');
  });
  it('never produces path traversal, leading dots or trailing dots/spaces', () => {
    expect(sanitizeBaseName('../../etc/passwd')).toBe('_._etc_passwd');
    expect(sanitizeBaseName('...hidden')).toBe('hidden');
    expect(sanitizeBaseName('name. . ')).toBe('name');
    expect(sanitizeBaseName('a..b')).toBe('a.b');
  });
  it('prefixes Windows reserved device names', () => {
    expect(sanitizeBaseName('CON')).toBe('_CON');
    expect(sanitizeBaseName('nul.png')).toBe('_nul');
    expect(sanitizeBaseName('com1')).toBe('_com1');
    expect(sanitizeBaseName('lpt9.tar')).toBe('_lpt9.tar');
    expect(sanitizeBaseName('console')).toBe('console');
    expect(sanitizeBaseName('CONIN$')).toBe('_CONIN$');
    expect(sanitizeBaseName('conout$.x')).toBe('_conout$.x');
    expect(sanitizeBaseName('CLOCK$')).toBe('_CLOCK$');
    expect(sanitizeBaseName('CON .tar')).toBe('_CON .tar');
  });
  it('limits length in characters and in UTF-8 bytes, without splitting emoji', () => {
    expect(Array.from(sanitizeBaseName('a'.repeat(300)))).toHaveLength(MAX_BASE_LENGTH);
    const enc = new TextEncoder();
    for (const ch of ['😀', '写', 'é']) {
      const out = sanitizeBaseName(ch.repeat(200));
      expect(enc.encode(out).length).toBeLessThanOrEqual(MAX_BASE_BYTES);
      expect(out).toBe(ch.repeat(Array.from(out).length));
    }
    // Room for " (999).webp" stays under 255 bytes.
    expect(enc.encode(sanitizeBaseName('写'.repeat(200)) + ' (999).webp').length).toBeLessThan(255);
  });
  it('falls back to "image" when nothing usable is left', () => {
    for (const s of ['', '   ', '...', '???', '.png', '\u202E']) expect(sanitizeBaseName(s)).toBe('image');
  });
  it('keeps non-Latin names', () => {
    expect(sanitizeBaseName('写真.png')).toBe('写真');
    expect(sanitizeBaseName('фото отпуск')).toBe('фото отпуск');
  });
  it('normalises Unicode to NFC', () => {
    expect(sanitizeBaseName('cafe\u0301')).toBe('caf\u00e9');
  });
});

describe('buildFilename', () => {
  it('builds name.ext for each format', () => {
    expect(buildFilename('https://ex.com/img/cat.webp', 'png')).toBe('cat.png');
    expect(buildFilename('https://ex.com/img/cat.png', 'jpg')).toBe('cat.jpg');
    expect(buildFilename('https://ex.com/img/cat.jpg', 'webp')).toBe('cat.webp');
  });
  it('uses "image" for data URLs and bare hosts', () => {
    expect(buildFilename('data:image/png;base64,AAAA', 'jpg')).toBe('image.jpg');
    expect(buildFilename('https://ex.com/', 'png')).toBe('image.png');
  });
});

describe('asciiFilename', () => {
  it('keeps letters, dropping accents, and replaces other scripts', () => {
    expect(asciiFilename('café au lait.png')).toBe('cafe au lait.png');
    expect(asciiFilename('Ångström.jpg')).toBe('Angstrom.jpg');
    expect(asciiFilename('写真.webp')).toBe('image.webp');
    expect(asciiFilename('photo 😀 1.png')).toBe('photo _ 1.png');
    expect(asciiFilename('ﬁle.png')).toBe('file.png');
  });
  it('leaves plain names alone', () => {
    expect(asciiFilename('sunset.png')).toBe('sunset.png');
  });
});

describe('originalFilename', () => {
  it('uses the recognised type for the extension, never the server', () => {
    expect(originalFilename('https://ex.com/a/photo.php?id=1', 'jpeg')).toBe('photo.jpg');
    expect(originalFilename('https://ex.com/x.webp', 'png')).toBe('x.png');
    expect(originalFilename('https://ex.com/scan', 'tiff')).toBe('scan.tif');
  });
  it('never offers SVG or unknown types', () => {
    expect(originalFilename('https://ex.com/logo.svg', 'svg')).toBeNull();
    expect(originalFilename('https://ex.com/x.png', 'unknown')).toBeNull();
  });
  it('falls back to an image extension in the URL when the bytes were never seen', () => {
    expect(originalFilename('https://ex.com/a/Cat.JPEG?x=1', undefined)).toBe('Cat.jpg');
    expect(originalFilename('https://ex.com/a/scan.tiff', undefined)).toBe('scan.tif');
    expect(originalFilename('https://ex.com/download.exe', undefined)).toBeNull();
    expect(originalFilename('https://ex.com/img?id=3', undefined)).toBeNull();
    expect(originalFilename('https://ex.com/logo.svg', undefined)).toBeNull();
  });
});
