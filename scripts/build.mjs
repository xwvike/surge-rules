#!/usr/bin/env node
/**
 * Aggregate upstream Surge rulesets into dist/ for GitHub Pages.
 */
import { spawnSync } from 'node:child_process';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countNonEmptyLines } from './rules.mjs';
import { parseNodeVersion, parsePnpmVersion } from './toolchain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CACHE = path.join(ROOT, '.cache');
const SUKKA_DIR = path.join(CACHE, 'SukkaW-Surge');
const CUSTOM_DOMAIN = 'rules.xwvike.com';

const UPSTREAMS = {
  sukka: {
    name: 'SukkaW/Surge',
    repo: 'https://github.com/SukkaW/Surge.git',
    branch: 'master',
  },
  metacubex: {
    name: 'MetaCubeX/meta-rules-dat',
    repo: 'https://github.com/MetaCubeX/meta-rules-dat.git',
    branch: 'meta',
    basePath: 'geo/geosite/classical',
    files: ['google.list', 'youtube.list', 'google-gemini.list', 'spotify.list'],
  },
  loyalsoldier: {
    name: 'Loyalsoldier/surge-rules',
    repo: 'https://github.com/Loyalsoldier/surge-rules.git',
    branch: 'release',
    files: [
      'direct.txt',
      'private.txt',
      'reject.txt',
      'icloud.txt',
      'apple.txt',
      'proxy.txt',
      'ruleset/telegramcidr.txt',
      'ruleset/cncidr.txt',
    ],
  },
};

const PREVIOUS_BUILD_URLS = [
  'https://codeload.github.com/SukkaLab/ruleset.skk.moe/tar.gz/master',
  'https://gitlab.com/SukkaW/ruleset.skk.moe/-/archive/master/ruleset.skk.moe-master.tar.gz',
];

function log(message) {
  console.log(`[build] ${message}`);
}

function run(cmd, args, opts = {}) {
  log(`$ ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, {
    stdio: 'inherit',
    encoding: 'utf8',
    ...opts,
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with ${result.status}`);
  }
}

function runCapture(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    encoding: 'utf8',
    ...opts,
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function gitSha(repo, branch) {
  const output = runCapture('git', ['ls-remote', repo, `refs/heads/${branch}`]);
  const sha = output.split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/i.test(sha)) {
    throw new Error(`Unable to resolve ${repo} ${branch}: ${output}`);
  }
  return sha;
}

async function download(url, dest) {
  log(`download ${url}`);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'xwvike-surge-rules-mirror' },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length === 0) {
    throw new Error(`Downloaded empty file from ${url}`);
  }
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  return buf;
}

async function seedPreviousBuild(publicDir) {
  await mkdir(publicDir, { recursive: true });
  const entries = await readdir(publicDir);
  if (entries.length > 0) return;

  const tarPath = path.join(CACHE, 'previous-build.tar.gz');
  let lastError;
  for (const url of PREVIOUS_BUILD_URLS) {
    try {
      await download(url, tarPath);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      log(`previous build download failed: ${error.message}`);
    }
  }
  if (lastError) throw lastError;

  run('tar', ['-xzf', tarPath, '-C', publicDir, '--strip-components=1']);
  if (!(await exists(path.join(publicDir, 'List')))) {
    throw new Error('Previous SukkaW build did not contain List/');
  }
}

async function ensurePnpm(expectedVersion) {
  const current = spawnSync('pnpm', ['-v'], { encoding: 'utf8' });
  if (current.status === 0 && current.stdout.trim() === expectedVersion) {
    return;
  }
  log(`installing pnpm@${expectedVersion}`);
  run('npm', ['install', '-g', '--allow-scripts=pnpm', `pnpm@${expectedVersion}`]);
}

async function buildSukka() {
  await rm(SUKKA_DIR, { recursive: true, force: true });
  await mkdir(CACHE, { recursive: true });
  run('git', [
    'clone',
    '--depth',
    '1',
    '--branch',
    UPSTREAMS.sukka.branch,
    UPSTREAMS.sukka.repo,
    SUKKA_DIR,
  ]);

  const sha = runCapture('git', ['rev-parse', 'HEAD'], { cwd: SUKKA_DIR });
  const nodeVersion = parseNodeVersion(await readFile(path.join(SUKKA_DIR, '.node-version'), 'utf8'));
  const pkg = JSON.parse(await readFile(path.join(SUKKA_DIR, 'package.json'), 'utf8'));
  const pnpmRequired = parsePnpmVersion(pkg.packageManager);
  const nodeMajor = process.versions.node.split('.')[0];

  if (!nodeVersion.major) {
    throw new Error(`SukkaW/Surge .node-version is invalid: ${JSON.stringify(nodeVersion.raw)}`);
  }
  if (nodeMajor !== nodeVersion.major) {
    throw new Error(
      `SukkaW/Surge requires Node ${nodeVersion.raw} (major ${nodeVersion.major}), current runtime is ${process.versions.node}`,
    );
  }
  if (!pnpmRequired) {
    throw new Error('SukkaW/Surge package.json is missing packageManager pnpm version');
  }

  await ensurePnpm(pnpmRequired);

  const publicDir = path.join(SUKKA_DIR, 'public');
  await seedPreviousBuild(publicDir);

  run('pnpm', ['install'], { cwd: SUKKA_DIR });
  run('pnpm', ['run', 'build'], {
    cwd: SUKKA_DIR,
    env: { ...process.env, PUBLIC_DIR: publicDir },
  });

  if (!(await exists(path.join(SUKKA_DIR, '.BUILD_FINISHED')))) {
    throw new Error('SukkaW/Surge build did not write .BUILD_FINISHED');
  }

  for (const folder of ['domainset', 'non_ip', 'ip']) {
    const src = path.join(publicDir, 'List', folder);
    const dest = path.join(DIST, 'List', folder);
    if (!(await exists(src))) {
      throw new Error(`SukkaW build missing ${src}`);
    }
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(src, dest, { recursive: true });
  }

  return { sha, nodeRequired: nodeVersion.raw, pnpmRequired };
}

async function fetchMetaCubeX(sha) {
  const destDir = path.join(DIST, 'metacubex');
  await mkdir(destDir, { recursive: true });
  for (const file of UPSTREAMS.metacubex.files) {
    const url = `https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/${sha}/${UPSTREAMS.metacubex.basePath}/${file}`;
    await download(url, path.join(destDir, file));
  }
}

async function fetchLoyalsoldier(sha) {
  for (const file of UPSTREAMS.loyalsoldier.files) {
    const url = `https://raw.githubusercontent.com/Loyalsoldier/surge-rules/${sha}/${file}`;
    await download(url, path.join(DIST, 'loyalsoldier', file));
  }
}

async function walkFiles(dir, prefix = '') {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(full, rel)));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.sort();
}

function htmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function writeIndex(manifest) {
  const groups = {
    'SukkaW DOMAIN-SET': [],
    'SukkaW non_ip RULE-SET': [],
    'SukkaW ip RULE-SET': [],
    MetaCubeX: [],
    Loyalsoldier: [],
    Site: [],
  };

  for (const file of Object.keys(manifest.files).sort()) {
    const href = `/${file}`;
    const item = `<li><a href="${htmlEscape(href)}">${htmlEscape(href)}</a> <small>${manifest.files[file].nonempty_lines} lines</small></li>`;
    if (file.startsWith('List/domainset/')) groups['SukkaW DOMAIN-SET'].push(item);
    else if (file.startsWith('List/non_ip/')) groups['SukkaW non_ip RULE-SET'].push(item);
    else if (file.startsWith('List/ip/')) groups['SukkaW ip RULE-SET'].push(item);
    else if (file.startsWith('metacubex/')) groups.MetaCubeX.push(item);
    else if (file.startsWith('loyalsoldier/')) groups.Loyalsoldier.push(item);
    else groups.Site.push(item);
  }

  const sections = Object.entries(groups)
    .filter(([, items]) => items.length > 0)
    .map(([title, items]) => `<h2>${htmlEscape(title)}</h2>\n<ul>\n${items.join('\n')}\n</ul>`)
    .join('\n');

  const upstreamItems = Object.entries(manifest.upstreams)
    .map(([name, info]) => `<li>${htmlEscape(name)} <code>${htmlEscape(info.ref)}</code> @ <code>${htmlEscape(info.sha)}</code></li>`)
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>rules.xwvike.com</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem auto; max-width: 880px; line-height: 1.5; color: #1b2832; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    small { color: #5b6b76; }
    a { color: #0b6e99; }
  </style>
</head>
<body>
  <h1>rules.xwvike.com</h1>
  <p>Self-hosted Surge ruleset mirror. Built ${htmlEscape(manifest.built_at)}.</p>
  <p><a href="/manifest.json">manifest.json</a></p>
  <h2>Upstreams</h2>
  <ul>
    ${upstreamItems}
  </ul>
  ${sections}
</body>
</html>
`;
  await writeFile(path.join(DIST, 'index.html'), html);
}

async function writeManifest(upstreams) {
  const files = {};
  for (const rel of await walkFiles(DIST)) {
    if (rel === 'manifest.json' || rel === 'index.html' || rel === 'CNAME' || rel === '.nojekyll') {
      continue;
    }
    const text = await readFile(path.join(DIST, rel), 'utf8');
    files[rel] = {
      nonempty_lines: countNonEmptyLines(text),
      bytes: Buffer.byteLength(text),
    };
  }

  const manifest = {
    built_at: new Date().toISOString(),
    domain: CUSTOM_DOMAIN,
    upstreams,
    files,
  };
  await writeFile(path.join(DIST, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

async function main() {
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });
  await mkdir(CACHE, { recursive: true });

  const metacubexSha = await gitSha(UPSTREAMS.metacubex.repo, UPSTREAMS.metacubex.branch);
  const loyalsoldierSha = await gitSha(UPSTREAMS.loyalsoldier.repo, UPSTREAMS.loyalsoldier.branch);

  const sukka = await buildSukka();
  await fetchMetaCubeX(metacubexSha);
  await fetchLoyalsoldier(loyalsoldierSha);

  await writeFile(path.join(DIST, 'CNAME'), `${CUSTOM_DOMAIN}\n`);
  await writeFile(path.join(DIST, '.nojekyll'), '');

  const manifest = await writeManifest({
    'SukkaW/Surge': {
      repo: UPSTREAMS.sukka.repo,
      ref: UPSTREAMS.sukka.branch,
      sha: sukka.sha,
      node: sukka.nodeRequired,
      pnpm: sukka.pnpmRequired,
    },
    'MetaCubeX/meta-rules-dat': {
      repo: UPSTREAMS.metacubex.repo,
      ref: UPSTREAMS.metacubex.branch,
      path: UPSTREAMS.metacubex.basePath,
      sha: metacubexSha,
    },
    'Loyalsoldier/surge-rules': {
      repo: UPSTREAMS.loyalsoldier.repo,
      ref: UPSTREAMS.loyalsoldier.branch,
      sha: loyalsoldierSha,
    },
  });
  await writeIndex(manifest);
  log(`wrote ${Object.keys(manifest.files).length} rule files to dist/`);
}

main().catch((error) => {
  console.error(`[build] ${error.stack || error.message}`);
  process.exit(1);
});
