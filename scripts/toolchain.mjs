#!/usr/bin/env node
/**
 * Print the Node and pnpm versions required by SukkaW/Surge.
 * Used by GitHub Actions so the workflow stays aligned with upstream.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/SukkaW/Surge.git';
const BRANCH = 'master';

export function parseNodeVersion(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  if (!cleaned) return { raw: '', major: '' };
  const major = cleaned.split('.')[0];
  return { raw: cleaned, major: /^\d+$/.test(major) ? major : '' };
}

export function parsePnpmVersion(packageManager) {
  const value = String(packageManager || '').trim();
  if (!value.startsWith('pnpm@')) return '';
  // Strip optional Corepack integrity hash suffix (e.g. pnpm@12.0.0+sha512...).
  return value.slice('pnpm@'.length).split('+')[0].trim();
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), 'sukka-toolchain-'));
  try {
    run('git', ['clone', '--depth', '1', '--branch', BRANCH, REPO, dir]);
    const nodeVersion = parseNodeVersion(await readFile(path.join(dir, '.node-version'), 'utf8'));
    const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const pnpmVersion = parsePnpmVersion(pkg.packageManager);
    if (!nodeVersion.major || !pnpmVersion) {
      throw new Error(
        `Unable to detect toolchain from SukkaW/Surge (node=${nodeVersion.raw}, packageManager=${pkg.packageManager || ''})`,
      );
    }
    process.stdout.write(`node=${nodeVersion.raw}\n`);
    process.stdout.write(`pnpm=${pnpmVersion}\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(`[toolchain] ${error.stack || error.message}`);
    process.exit(1);
  });
}
