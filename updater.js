import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';

const OWNER = 'zakizaki604803894-sys';
const REPOSITORY = 'ZAKI_DEV';
const BRANCH = 'main';
const DEFAULT_CHANNEL = 'stable';
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_FILES = 1000;
const ALLOWED_ROOT_FILES = new Set(['app.js', 'handler.js']);
const ALLOWED_DIRECTORIES = new Set(['core', 'plugins', 'lib', 'src', 'Z']);

function log(message) {
  console.log(`[ZAKI_UPDATE] ${message}`);
}

function compareVersions(a, b) {
  const parse = value => String(value).split('.').map(part => Number(part));
  const aa = parse(a);
  const bb = parse(b);
  for (let i = 0; i < 3; i++) {
    const x = aa[i] || 0;
    const y = bb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function validVersion(value) {
  return typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);
}

function validRelativeCodePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/')) return false;
  if (value.split('/').some(part => !part || part === '.' || part === '..')) return false;
  const normalized = path.posix.normalize(value);
  if (normalized !== value) return false;
  const parts = value.split('/');
  const ext = path.posix.extname(value).toLowerCase();
  if (!['.js', '.mjs', '.cjs'].includes(ext)) return false;
  if (parts.length === 1) return ALLOWED_ROOT_FILES.has(value);
  return ALLOWED_DIRECTORIES.has(parts[0]);
}

function rawUrl(channel, relativePath) {
  const encoded = relativePath.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/updates/${channel}/payload/${encoded}`;
}

async function fetchBytes(url, maxBytes, label) {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': 'ZAKI-DEV-Central-Updater/1.0' }
  });
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) throw new Error(`${label}: content is too large`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error(`${label}: content is too large`);
  return bytes;
}

async function assertNoSymlink(root, target, includeTarget = true) {
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('target escapes bot directory');
  const parts = relative.split(path.sep);
  const end = includeTarget ? parts.length : Math.max(0, parts.length - 1);
  let cursor = root;
  for (let i = 0; i < end; i++) {
    cursor = path.join(cursor, parts[i]);
    try {
      const info = await fs.lstat(cursor);
      if (info.isSymbolicLink()) throw new Error(`symlink target rejected: ${relative}`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
}

async function readState(statePath) {
  try {
    const parsed = JSON.parse(await fs.readFile(statePath, 'utf8'));
    if (!parsed || typeof parsed.version !== 'string') throw new Error('invalid update state');
    return parsed;
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: '0.0.0' };
    throw new Error(`cannot read updater state: ${error.message}`);
  }
}

async function keepBackup(root, backupRoot) {
  // Backups are intentionally retained; the updater never deletes user data.
  await fs.mkdir(backupRoot, { recursive: true });
  return backupRoot;
}

/**
 * Download and install a signed-by-hash (SHA-256) code release from this repository.
 * The manifest and file hashes are served over HTTPS from the fixed GitHub repository.
 * No shell commands are executed, and runtime data/configuration is never an update target.
 */
export async function runCentralUpdate({ root = process.cwd(), channel = process.env.ZAKI_UPDATE_CHANNEL || DEFAULT_CHANNEL } = {}) {
  if (String(process.env.ZAKI_UPDATE_ENABLED || 'true').toLowerCase() === 'false') {
    log('automatic updates are disabled by ZAKI_UPDATE_ENABLED=false');
    return { updated: false, reason: 'disabled' };
  }
  if (channel !== 'stable') {
    log(`unsupported update channel "${channel}"; using stable is required`);
    return { updated: false, reason: 'unsupported-channel' };
  }

  const botRoot = path.resolve(root);
  const statePath = path.join(botRoot, '.zaki-update-state.json');
  const manifestUrl = `https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/updates/${channel}/manifest.json`;
  let stageRoot;
  let backupRoot;
  const applied = [];

  try {
    const state = await readState(statePath);
    const manifestBytes = await fetchBytes(manifestUrl, MAX_MANIFEST_BYTES, 'manifest');
    let manifest;
    try { manifest = JSON.parse(manifestBytes.toString('utf8')); }
    catch { throw new Error('manifest is not valid JSON'); }

    if (manifest?.schemaVersion !== 1 || manifest?.channel !== channel || !validVersion(manifest?.version)) {
      throw new Error('manifest schema, channel, or version is invalid');
    }
    if (!Array.isArray(manifest.files) || manifest.files.length > MAX_FILES) {
      throw new Error('manifest file list is invalid or too large');
    }

    const versionOrder = compareVersions(manifest.version, state.version || '0.0.0');
    if (versionOrder === 0) {
      log(`already on release ${manifest.version}`);
      return { updated: false, reason: 'up-to-date', version: manifest.version };
    }
    if (versionOrder < 0 && process.env.ZAKI_UPDATE_ALLOW_DOWNGRADE !== 'true') {
      throw new Error(`refusing downgrade ${state.version} -> ${manifest.version}`);
    }

    const seen = new Set();
    let totalBytes = 0;
    const plans = [];
    for (const entry of manifest.files) {
      const target = entry?.target;
      const source = entry?.source;
      if (!validRelativeCodePath(target) || !validRelativeCodePath(source) || target !== source) {
        throw new Error(`disallowed update path: ${String(target)}`);
      }
      if (seen.has(target)) throw new Error(`duplicate update target: ${target}`);
      seen.add(target);
      if (!Number.isInteger(entry.sizeBytes) || entry.sizeBytes < 0 || entry.sizeBytes > MAX_FILE_BYTES) {
        throw new Error(`invalid file size for ${target}`);
      }
      if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
        throw new Error(`invalid SHA-256 for ${target}`);
      }
      totalBytes += entry.sizeBytes;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('release exceeds total download limit');
      const destination = path.resolve(botRoot, ...target.split('/'));
      await assertNoSymlink(botRoot, destination, false);
      plans.push({ ...entry, destination, url: rawUrl(channel, source) });
    }

    const stamp = `${manifest.version}-${Date.now()}`;
    stageRoot = path.join(botRoot, '.zaki-update-staging', stamp);
    backupRoot = path.join(botRoot, '.zaki-backups', stamp);
    await fs.mkdir(stageRoot, { recursive: true });
    await keepBackup(botRoot, backupRoot);

    // Download and verify every file before changing any existing file.
    // A small worker pool avoids hundreds of strictly serial HTTP round trips.
    let nextPlan = 0;
    const workers = Array.from({ length: Math.min(8, plans.length) }, async () => {
      while (true) {
        const index = nextPlan++;
        if (index >= plans.length) return;
        const plan = plans[index];
        const bytes = await fetchBytes(plan.url, MAX_FILE_BYTES, plan.target);
        if (bytes.length !== plan.sizeBytes) throw new Error(`size mismatch for ${plan.target}`);
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (digest !== plan.sha256.toLowerCase()) throw new Error(`SHA-256 mismatch for ${plan.target}`);
        const staged = path.join(stageRoot, ...plan.target.split('/'));
        await fs.mkdir(path.dirname(staged), { recursive: true });
        await fs.writeFile(staged, bytes, { flag: 'wx' });
        plan.staged = staged;
      }
    });
    await Promise.all(workers);

    // Back up existing files, then atomically replace/create the allow-listed source files.
    for (const plan of plans) {
      await fs.mkdir(path.dirname(plan.destination), { recursive: true });
      await assertNoSymlink(botRoot, plan.destination, true);
      let existed = false;
      try {
        const info = await fs.lstat(plan.destination);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error(`non-regular target rejected: ${plan.target}`);
        existed = true;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      const backup = path.join(backupRoot, ...plan.target.split('/'));
      if (existed) {
        await fs.mkdir(path.dirname(backup), { recursive: true });
        await fs.copyFile(plan.destination, backup);
      }
      applied.push({ destination: plan.destination, backup, existed });
      const temporary = `${plan.destination}.zaki-tmp-${process.pid}`;
      await fs.copyFile(plan.staged, temporary);
      await fs.rename(temporary, plan.destination);
    }

    const nextState = {
      version: manifest.version,
      channel,
      updatedAt: new Date().toISOString(),
      files: plans.length
    };
    const stateTemp = `${statePath}.tmp-${process.pid}`;
    await fs.writeFile(stateTemp, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
    await fs.rename(stateTemp, statePath);

    log(`installed release ${manifest.version}; ${plans.length} source file(s) updated`);
    if (plans.length) log(`rollback copies saved in ${path.relative(botRoot, backupRoot)}`);
    return { updated: plans.length > 0, version: manifest.version, count: plans.length };
  } catch (error) {
    // Restore the previous state if an error occurs during the replacement phase.
    for (const item of applied.reverse()) {
      try {
        if (item.existed) {
          const temporary = `${item.destination}.zaki-restore-${process.pid}`;
          await fs.copyFile(item.backup, temporary);
          await fs.rename(temporary, item.destination);
        } else {
          await fs.rm(item.destination, { force: true });
        }
      } catch (restoreError) {
        console.error(`[ZAKI_UPDATE] rollback failed for ${item.destination}: ${restoreError.message}`);
      }
    }
    console.warn(`[ZAKI_UPDATE] update skipped; existing bot files were kept/restored: ${error.message}`);
    return { updated: false, reason: 'error', error: error.message };
  } finally {
    if (stageRoot) await fs.rm(stageRoot, { recursive: true, force: true }).catch(() => {});
    const stagingParent = path.join(botRoot, '.zaki-update-staging');
    await fs.rm(stagingParent, { recursive: false, force: true }).catch(() => {});
  }
}

export default runCentralUpdate;
