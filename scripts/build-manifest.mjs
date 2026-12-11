import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const payloadRoot = path.join(repoRoot, 'updates', 'stable', 'payload');
const manifestPath = path.join(repoRoot, 'updates', 'stable', 'manifest.json');
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error('Usage: node scripts/build-manifest.mjs <version>   e.g. 1.0.1');
  process.exit(1);
}

const rootFiles = new Set(['app.js', 'handler.js']);
const directories = new Set(['core', 'plugins', 'lib', 'src', 'Z']);
function allowed(relative) {
  const normalized = relative.split(path.sep).join('/');
  if (normalized.includes('\\') || normalized.startsWith('/')) return false;
  const parts = normalized.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) return false;
  if (!['.js', '.mjs', '.cjs'].includes(path.posix.extname(normalized).toLowerCase())) return false;
  return parts.length === 1 ? rootFiles.has(normalized) : directories.has(parts[0]);
}

async function walk(directory, prefix = '') {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed in payload: ${rel}`);
    if (entry.isDirectory()) out.push(...await walk(full, rel));
    else if (entry.isFile()) {
      if (!allowed(rel)) throw new Error(`Disallowed file in payload: ${rel}`);
      out.push({ rel, full });
    }
  }
  return out;
}

const files = await walk(payloadRoot);
const manifest = {
  schemaVersion: 1,
  channel: 'stable',
  version,
  generatedAt: new Date().toISOString(),
  files: []
};
for (const file of files) {
  const bytes = await fs.readFile(file.full);
  manifest.files.push({
    target: file.rel,
    source: file.rel,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex')
  });
}
await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Manifest created for release ${version}: ${files.length} file(s).`);
console.log(`Manifest: ${path.relative(repoRoot, manifestPath)}`);
