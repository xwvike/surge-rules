#!/usr/bin/env node
/**
 * Anti-poisoning validation gate. Must pass before GitHub Pages deploy.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyRuleset,
  countNonEmptyLines,
  countRuleLines,
  findPoisonHits,
} from './rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DIST = path.join(ROOT, 'dist');
const DEFAULT_MANIFEST_URL = 'https://rules.xwvike.com/manifest.json';

export const DROP_THRESHOLD = 0.35;
export const SURGE_THRESHOLD = 1.0;
export const MIN_DELTA_LINES = 20;

export const REQUIRED_FILES = {
  'List/domainset/apple_cdn.conf': 20,
  'List/domainset/cdn.conf': 200,
  'List/domainset/download.conf': 100,
  'List/domainset/game-download.conf': 10,
  'List/domainset/icloud_private_relay.conf': 5,
  'List/domainset/reject.conf': 50000,
  'List/domainset/reject_extra.conf': 50000,
  'List/domainset/reject_phishing.conf': 20000,
  'List/domainset/reject_sukka.conf': 1,
  'List/domainset/speedtest.conf': 50,
  'List/non_ip/ai.conf': 10,
  'List/non_ip/apple_cdn.conf': 1,
  'List/non_ip/apple_cn.conf': 5,
  'List/non_ip/apple_intelligence.conf': 3,
  'List/non_ip/apple_services.conf': 5,
  'List/non_ip/cdn.conf': 20,
  'List/non_ip/cloudmounter.conf': 10,
  'List/non_ip/direct.conf': 50,
  'List/non_ip/domestic.conf': 50,
  'List/non_ip/domestic_cdn.conf': 10,
  'List/non_ip/download.conf': 5,
  'List/non_ip/gitlab.conf': 3,
  'List/non_ip/global.conf': 50,
  'List/non_ip/global_plus.conf': 1,
  'List/non_ip/lan.conf': 10,
  'List/non_ip/microsoft.conf': 10,
  'List/non_ip/microsoft_cdn.conf': 10,
  'List/non_ip/my_direct.conf': 1,
  'List/non_ip/my_git.conf': 1,
  'List/non_ip/my_plus.conf': 1,
  'List/non_ip/my_proxy.conf': 1,
  'List/non_ip/my_reject.conf': 5,
  'List/non_ip/my_tw.conf': 1,
  'List/non_ip/my_us.conf': 1,
  'List/non_ip/neteasemusic.conf': 3,
  'List/non_ip/reject-drop.conf': 5,
  'List/non_ip/reject-no-drop.conf': 5,
  'List/non_ip/reject-url-regex.conf': 10,
  'List/non_ip/reject.conf': 50,
  'List/non_ip/sogouinput.conf': 3,
  'List/non_ip/stream.conf': 20,
  'List/non_ip/stream_biliintl.conf': 3,
  'List/non_ip/stream_eu.conf': 3,
  'List/non_ip/stream_hk.conf': 3,
  'List/non_ip/stream_jp.conf': 3,
  'List/non_ip/stream_kr.conf': 3,
  'List/non_ip/stream_tw.conf': 3,
  'List/non_ip/stream_us.conf': 3,
  'List/non_ip/telegram.conf': 3,
  'List/ip/ai.conf': 20,
  'List/ip/apple_services.conf': 3,
  'List/ip/cdn.conf': 3,
  'List/ip/china_ip.conf': 1000,
  'List/ip/china_ip_ipv6.conf': 200,
  'List/ip/domestic.conf': 3,
  'List/ip/download.conf': 3,
  'List/ip/lan.conf': 3,
  'List/ip/neteasemusic.conf': 3,
  'List/ip/reject.conf': 20,
  'List/ip/stream.conf': 5,
  'List/ip/stream_biliintl.conf': 1,
  'List/ip/stream_eu.conf': 1,
  'List/ip/stream_hk.conf': 1,
  'List/ip/stream_jp.conf': 1,
  'List/ip/stream_kr.conf': 1,
  'List/ip/stream_tw.conf': 1,
  'List/ip/stream_us.conf': 1,
  'List/ip/telegram.conf': 3,
  'List/ip/telegram_asn.conf': 1,
  'List/ip/teleproto.conf': 1,
  'metacubex/google.list': 100,
  'metacubex/youtube.list': 20,
  'metacubex/google-gemini.list': 10,
  'metacubex/spotify.list': 10,
  'loyalsoldier/direct.txt': 10000,
  'loyalsoldier/private.txt': 50,
  'loyalsoldier/reject.txt': 50000,
  'loyalsoldier/icloud.txt': 20,
  'loyalsoldier/apple.txt': 50,
  'loyalsoldier/proxy.txt': 5000,
  'loyalsoldier/ruleset/telegramcidr.txt': 5,
  'loyalsoldier/ruleset/cncidr.txt': 1000,
};

export const CORE_DELTA_FILES = [
  'List/domainset/reject.conf',
  'List/domainset/reject_extra.conf',
  'List/domainset/reject_phishing.conf',
  'List/non_ip/direct.conf',
  'List/non_ip/reject.conf',
  'List/non_ip/global.conf',
  'List/ip/china_ip.conf',
  'List/ip/reject.conf',
  'metacubex/google.list',
  'metacubex/youtube.list',
  'metacubex/google-gemini.list',
  'metacubex/spotify.list',
  'loyalsoldier/direct.txt',
  'loyalsoldier/private.txt',
  'loyalsoldier/reject.txt',
  'loyalsoldier/icloud.txt',
  'loyalsoldier/apple.txt',
  'loyalsoldier/proxy.txt',
  'loyalsoldier/ruleset/telegramcidr.txt',
  'loyalsoldier/ruleset/cncidr.txt',
];

function parseArgs(argv) {
  const options = {
    dist: DEFAULT_DIST,
    manifestUrl: DEFAULT_MANIFEST_URL,
    skipDelta: process.env.SKIP_DELTA_CHECK === 'true' || process.env.SKIP_DELTA_CHECK === '1',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist') options.dist = path.resolve(argv[++i]);
    else if (arg === '--manifest-url') options.manifestUrl = argv[++i];
    else if (arg === '--skip-delta') options.skipDelta = true;
    else if (arg === '--help') options.help = true;
  }
  return options;
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function listDirectRejectFiles(dist) {
  const files = [
    'loyalsoldier/direct.txt',
    'loyalsoldier/private.txt',
    'loyalsoldier/reject.txt',
  ];
  for (const folder of ['List/domainset', 'List/non_ip']) {
    const dir = path.join(dist, folder);
    if (!(await exists(dir))) continue;
    const entries = await readdir(dir);
    for (const name of entries) {
      if (/^(direct|domestic|lan|my_direct|my_reject|reject)/i.test(name)) {
        files.push(`${folder}/${name}`);
      }
    }
  }
  return files;
}

export async function checkRequiredFiles(dist) {
  const errors = [];
  const counts = {};

  for (const [rel, floor] of Object.entries(REQUIRED_FILES)) {
    const full = path.join(dist, rel);
    if (!(await exists(full))) {
      errors.push(`missing required file: ${rel}`);
      continue;
    }
    const text = await readFile(full, 'utf8');
    if (text.trim() === '') {
      errors.push(`empty required file: ${rel}`);
      continue;
    }
    if (countRuleLines(text) === 0) {
      errors.push(`required file has no active rules (comments only): ${rel}`);
      continue;
    }
    const nonempty = countNonEmptyLines(text);
    counts[rel] = nonempty;
    if (nonempty < floor) {
      errors.push(`${rel} has ${nonempty} non-empty lines, below floor ${floor}`);
    }
  }

  const cnamePath = path.join(dist, 'CNAME');
  if (!(await exists(cnamePath))) {
    errors.push('missing required file: CNAME');
  } else {
    const cname = (await readFile(cnamePath, 'utf8')).trim();
    if (cname !== 'rules.xwvike.com') {
      errors.push(`CNAME must be rules.xwvike.com, got ${JSON.stringify(cname)}`);
    }
  }

  return { errors, counts };
}

export function compareLineCounts(currentCounts, previousManifest) {
  const errors = [];
  const previousFiles = previousManifest?.files || {};

  for (const rel of CORE_DELTA_FILES) {
    const current = currentCounts[rel];
    const previousEntry = previousFiles[rel];
    const previous = typeof previousEntry === 'number'
      ? previousEntry
      : previousEntry?.nonempty_lines;

    if (typeof current !== 'number') {
      errors.push(`delta check missing current count for ${rel}`);
      continue;
    }
    // First rollout of a newly hosted file has no previous live count yet.
    if (typeof previous !== 'number' || previous <= 0) {
      continue;
    }

    // Small lists (e.g. telegramcidr) can swing by a high percentage on minor
    // legitimate edits; floors still guard against collapse.
    if (Math.abs(current - previous) < MIN_DELTA_LINES) {
      continue;
    }

    const drop = (previous - current) / previous;
    const surge = (current - previous) / previous;
    if (drop > DROP_THRESHOLD) {
      errors.push(
        `${rel} dropped ${(drop * 100).toFixed(1)}% (${previous} -> ${current}), threshold ${DROP_THRESHOLD * 100}%`,
      );
    } else if (surge > SURGE_THRESHOLD) {
      errors.push(
        `${rel} surged ${(surge * 100).toFixed(1)}% (${previous} -> ${current}), threshold ${SURGE_THRESHOLD * 100}%`,
      );
    }
  }

  return errors;
}

export async function fetchLiveManifest(url) {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'xwvike-surge-rules-validator' },
      redirect: 'follow',
    });
    if (response.status !== 200) {
      return { skipped: true, reason: `live manifest HTTP ${response.status}` };
    }
    const data = await response.json();
    if (!data || typeof data !== 'object' || !data.files) {
      return { skipped: true, reason: 'live manifest missing files map' };
    }
    return { skipped: false, manifest: data };
  } catch (error) {
    return { skipped: true, reason: `live manifest unreachable: ${error.message}` };
  }
}

export async function checkPoison(dist) {
  const errors = [];
  const files = await listDirectRejectFiles(dist);
  for (const rel of files) {
    const full = path.join(dist, rel);
    if (!(await exists(full))) {
      errors.push(`poison check missing file: ${rel}`);
      continue;
    }
    const text = await readFile(full, 'utf8');
    const hits = findPoisonHits(text, { kind: classifyRuleset(rel) });
    for (const hit of hits) {
      errors.push(
        `${rel}:${hit.line} poisons ${hit.critical} via ${hit.type}: ${hit.rule}`,
      );
    }
  }
  return errors;
}

export async function validateDist(options) {
  const errors = [];
  const required = await checkRequiredFiles(options.dist);
  errors.push(...required.errors);

  if (options.skipDelta) {
    console.log('[validate] skipping line-count delta check (override)');
  } else {
    const live = await fetchLiveManifest(options.manifestUrl);
    if (live.skipped) {
      console.log(`[validate] skipping line-count delta check (${live.reason})`);
    } else {
      errors.push(...compareLineCounts(required.counts, live.manifest));
    }
  }

  errors.push(...(await checkPoison(options.dist)));
  return errors;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/validate.mjs [--dist dist] [--manifest-url URL] [--skip-delta]');
    return;
  }

  const errors = await validateDist(options);
  if (errors.length > 0) {
    console.error('[validate] FAILED');
    for (const error of errors) console.error(` - ${error}`);
    process.exit(1);
  }
  console.log('[validate] passed');
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(`[validate] ${error.stack || error.message}`);
    process.exit(1);
  });
}
