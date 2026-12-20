// Every locale has every message, placeholders line up, store limits are met,
// and every key the pages and code use exists.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../../extension/', import.meta.url).pathname;
const locales = readdirSync(join(root, '_locales'));
const load = (/** @type {string} */ l) => JSON.parse(readFileSync(join(root, '_locales', l, 'messages.json'), 'utf8'));
const en = load('en');

function filesIn(/** @type {string} */ dir, /** @type {RegExp} */ re) {
  /** @type {string[]} */
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...filesIn(p, re));
    else if (re.test(e.name)) out.push(p);
  }
  return out;
}

describe('locales', () => {
  it('ships English, French, German and Spanish', () => {
    expect(locales.sort()).toEqual(['de', 'en', 'es', 'fr']);
  });
  for (const l of locales) {
    it(`${l}: same keys and placeholders as English, within store limits`, () => {
      const m = load(l);
      expect(Object.keys(m).sort()).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(m)) {
        expect(v.message.trim().length, k).toBeGreaterThan(0);
        const used = (v.message.match(/\$([A-Z_]+)\$/g) ?? []).map((s) => s.slice(1, -1).toLowerCase()).sort();
        expect(used, k).toEqual(Object.keys(v.placeholders ?? {}).sort());
      }
      expect(m.extName.message.length).toBeLessThanOrEqual(75);
      expect(m.extDescription.message.length).toBeLessThanOrEqual(132);
      expect(m.extShortName.message.length).toBeLessThanOrEqual(12);
    });
  }
  it('every data-i18n key and t()/getMessage() key exists', () => {
    const keys = new Set();
    for (const f of filesIn(root, /\.html$/)) for (const m of readFileSync(f, 'utf8').matchAll(/data-i18n="([^"]+)"/g)) keys.add(m[1]);
    for (const f of filesIn(root, /\.js$/)) for (const m of readFileSync(f, 'utf8').matchAll(/(?:\bt|getMessage)\('([A-Za-z0-9_]+)'/g)) keys.add(m[1]);
    for (const f of filesIn(root, /status\.js$/)) for (const m of readFileSync(f, 'utf8').matchAll(/'(status[A-Za-z]+)'/g)) keys.add(m[1]);
    const manifest = readFileSync(join(root, 'manifest.json'), 'utf8');
    for (const m of manifest.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) keys.add(m[1]);
    expect(keys.size).toBeGreaterThan(30);
    for (const k of keys) expect(en, `missing key ${k}`).toHaveProperty(k);
  });
});
