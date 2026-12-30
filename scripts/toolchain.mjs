#!/usr/bin/env node
/**
 * Print the Node and pnpm versions required by SukkaW/Surge.
 * Used by GitHub Actions so the workflow stays aligned with upstream.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = 'https://github.com/SukkaW/Surge.git';
const BRANCH = 'master';

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

const dir = await mkdtemp(path.join(tmpdir(), 'sukka-toolchain-'));
try {
  run('git', ['clone', '--depth', '1', '--branch', BRANCH, REPO, dir]);
  const nodeVersion = (await readFile(path.join(dir, '.node-version'), 'utf8')).trim();
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const packageManager = String(pkg.packageManager || '');
  const pnpmVersion = packageManager.startsWith('pnpm@')
    ? packageManager.slice('pnpm@'.length)
    : '';
  if (!nodeVersion || !pnpmVersion) {
    throw new Error(`Unable to detect toolchain from SukkaW/Surge (node=${nodeVersion}, packageManager=${packageManager})`);
  }
  process.stdout.write(`node=${nodeVersion}\n`);
  process.stdout.write(`pnpm=${pnpmVersion}\n`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
