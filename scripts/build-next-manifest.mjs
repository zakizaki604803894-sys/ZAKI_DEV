import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(repoRoot, 'updates', 'stable', 'manifest.json');
const builderPath = path.join(repoRoot, 'scripts', 'build-manifest.mjs');

let currentVersion = '1.0.0';
try {
  const current = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (typeof current.version === 'string' && /^\d+\.\d+\.\d+$/.test(current.version)) {
    currentVersion = current.version;
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const [major, minor, patch] = currentVersion.split('.').map(Number);
const nextVersion = `${major}.${minor}.${patch + 1}`;
console.log(`Building next stable release: ${currentVersion} -> ${nextVersion}`);

const result = spawnSync(process.execPath, [builderPath, nextVersion], {
  cwd: repoRoot,
  stdio: 'inherit'
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
