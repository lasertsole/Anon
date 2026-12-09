/**
 * The version gate must work on Windows checkouts too: `core.autocrlf=true`
 * rewrites Cargo.lock to CRLF, while the lockfile parser originally matched
 * only LF. A tag build runs `version.mjs check --tag` on every platform, so a
 * CRLF-only failure blocks the whole release.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')).version;

/** Copy the version gate and its three carriers into a scratch repo. */
function crlfRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'anon-version-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'src-tauri'), { recursive: true });
  cpSync(join(ROOT, 'scripts/version.mjs'), join(dir, 'scripts/version.mjs'));
  for (const name of ['tauri.conf.json', 'Cargo.toml', 'Cargo.lock']) {
    const text = readFileSync(join(ROOT, 'src-tauri', name), 'utf8');
    writeFileSync(join(dir, 'src-tauri', name), text.replace(/\r?\n/g, '\r\n'));
  }
  return dir;
}

function run(dir, args) {
  return spawnSync(process.execPath, ['scripts/version.mjs', ...args], {
    cwd: dir,
    encoding: 'utf8'
  });
}

test('check accepts a CRLF Cargo.lock for a release tag', () => {
  const dir = crlfRepo();
  try {
    const result = run(dir, ['check', '--tag', `v${VERSION}`]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`version: OK \\(${VERSION}, tag v${VERSION}\\)`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('set stamps a CRLF Cargo.lock without changing its line endings', () => {
  const dir = crlfRepo();
  try {
    const result = run(dir, ['set', '9.8.7']);
    assert.equal(result.status, 0, result.stderr);
    const lock = readFileSync(join(dir, 'src-tauri/Cargo.lock'), 'utf8');
    assert.match(lock, /name = "app"\r\nversion = "9\.8\.7"/);
    assert.equal(lock.includes('\n'), true);
    assert.equal(lock.replace(/\r\n/g, '').includes('\r'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
