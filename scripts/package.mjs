// Builds the Chrome Web Store upload: dist/esote-image-saver-<version>.zip and its SHA-256.
// The zip is reproducible: same source, same bytes (sorted entries, fixed timestamps, no extra
// attributes), so anyone can rebuild it from the tagged commit and compare the checksum.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(join(ROOT, 'extension/manifest.json'), 'utf8'));
if (pkg.version !== manifest.version) throw new Error(`package.json ${pkg.version} != manifest ${manifest.version}`);

/** @param {string} dir @returns {Promise<string[]>} */
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const tmp = await mkdtemp(join(tmpdir(), 'esote-pkg-'));
try {
  const stage = join(tmp, 'ext');
  await cp(join(ROOT, 'extension'), stage, { recursive: true });
  const files = (await walk(stage)).map((f) => relative(stage, f)).sort();
  // Nothing but shipping files may be in the package.
  const bad = files.filter((f) => !/^(manifest\.json|_locales\/[a-z]{2}\/messages\.json|icons\/icon-\d+\.png|src\/.+\.(js|html)|pages\/.+\.(js|html|css))$/.test(f));
  if (bad.length) throw new Error(`Unexpected files in extension/: ${bad.join(', ')}`);
  const fixed = new Date('2026-01-01T00:00:00Z');
  for (const f of files) {
    await chmod(join(stage, f), 0o644);
    await utimes(join(stage, f), fixed, fixed);
  }
  await mkdir(join(ROOT, 'dist'), { recursive: true });
  const zipPath = join(ROOT, 'dist', `esote-image-saver-${manifest.version}.zip`);
  await rm(zipPath, { force: true });
  execFileSync('zip', ['-X', '-q', '-9', zipPath, ...files], { cwd: stage, env: { ...process.env, TZ: 'UTC' } });
  const sha = createHash('sha256').update(await readFile(zipPath)).digest('hex');
  await writeFile(`${zipPath}.sha256`, `${sha}  ${relative(join(ROOT, 'dist'), zipPath)}\n`);
  console.log(`${relative(ROOT, zipPath)}  ${files.length} files  sha256 ${sha}`);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
