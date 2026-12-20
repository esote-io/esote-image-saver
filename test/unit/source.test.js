import { describe, expect, it } from 'vitest';
import { ALL_SITES_PATTERNS, classifySource, hostFromPattern } from '../../extension/src/lib/source.js';

describe('classifySource', () => {
  it('maps http(s) images to an origin permission pattern', () => {
    expect(classifySource('https://cdn.ex.com/a/b.png?x=1')).toEqual({ kind: 'http', origin: 'https://cdn.ex.com', pattern: 'https://cdn.ex.com/*' });
    expect(classifySource('http://ex.com:8080/b.png')).toEqual({ kind: 'http', origin: 'http://ex.com:8080', pattern: 'http://ex.com:8080/*' });
  });
  it('accepts data:image URLs without any permission', () => {
    expect(classifySource('data:image/png;base64,AAAA')).toEqual({ kind: 'data' });
    expect(classifySource('DATA:IMAGE/svg+xml,<svg/>')).toEqual({ kind: 'data' });
  });
  it('refuses non-image data URLs, blob URLs, other schemes and junk', () => {
    expect(classifySource('data:text/html,<script>')).toEqual({ kind: 'unsupported', reason: 'scheme' });
    expect(classifySource('blob:https://ex.com/1234')).toEqual({ kind: 'unsupported', reason: 'blob' });
    expect(classifySource('file:///etc/passwd')).toEqual({ kind: 'unsupported', reason: 'scheme' });
    expect(classifySource('chrome://settings')).toEqual({ kind: 'unsupported', reason: 'scheme' });
    expect(classifySource('javascript:alert(1)')).toEqual({ kind: 'unsupported', reason: 'scheme' });
    expect(classifySource('')).toEqual({ kind: 'unsupported', reason: 'invalid' });
    expect(classifySource(undefined)).toEqual({ kind: 'unsupported', reason: 'invalid' });
    expect(classifySource('not a url')).toEqual({ kind: 'unsupported', reason: 'invalid' });
  });
  it('refuses URLs with embedded credentials', () => {
    expect(classifySource('https://user:pw@ex.com/a.png')).toEqual({ kind: 'unsupported', reason: 'invalid' });
  });
});

describe('hostFromPattern', () => {
  it('shows hosts for single-site patterns only', () => {
    expect(hostFromPattern('https://cdn.ex.com/*')).toBe('cdn.ex.com');
    expect(hostFromPattern('http://ex.com:8080/*')).toBe('ex.com:8080 (http)');
    for (const p of [...ALL_SITES_PATTERNS, '<all_urls>', '*://*/*', 'https://*.ex.com/*', 'https://ex.com/path/*']) {
      expect(hostFromPattern(p)).toBeNull();
    }
  });
});
