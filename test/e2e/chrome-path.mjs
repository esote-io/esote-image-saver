// Finds a Chrome that can load unpacked extensions (Chrome for Testing or Chromium).
import { existsSync } from 'node:fs';
export function chromePath() {
  const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error('No Chrome found. Set CHROME_PATH to Chrome for Testing.');
  return found;
}
