import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkPoison,
  checkRequiredFiles,
  compareLineCounts,
  CORE_DELTA_FILES,
  REQUIRED_FILES,
  validateDist,
} from './validate.mjs';
import { findPoisonHits } from './rules.mjs';

async function writeRel(root, rel, contents) {
  const full = path.join(root, rel);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, contents);
}

function lines(count, prefix = 'example') {
  return Array.from({ length: count }, (_, i) => `${prefix}${i}.test`).join('\n') + '\n';
}

async function writeValidFixture(root) {
  for (const [rel, floor] of Object.entries(REQUIRED_FILES)) {
    const count = Math.max(floor, 2);
    if (rel.startsWith('List/non_ip/') || rel.startsWith('metacubex/')) {
      const body = Array.from({ length: count }, (_, i) => `DOMAIN-SUFFIX,${path.basename(rel)}-${i}.example`).join('\n') + '\n';
      await writeRel(root, rel, body);
    } else if (rel.startsWith('List/ip/')) {
      const body = Array.from({ length: count }, (_, i) => `IP-CIDR,10.${Math.floor(i / 256)}.${i % 256}.0/24,no-resolve`).join('\n') + '\n';
      await writeRel(root, rel, body);
    } else {
      await writeRel(root, rel, lines(count, `${path.basename(rel)}-`));
    }
  }
  await writeRel(root, 'CNAME', 'rules.xwvike.com\n');
}

describe('poison detection', () => {
  it('flags exact, suffix, and domainset matches for critical domains', () => {
    const ruleset = [
      '# comment google.com',
      'DOMAIN,google.com',
      'DOMAIN-SUFFIX,github.com',
      'DOMAIN-KEYWORD,google',
      'DOMAIN-SUFFIX,google.com.hk',
      'DOMAIN,notgoogle.com',
      'URL-REGEX,^https://www.google.com',
    ].join('\n');
    const hits = findPoisonHits(ruleset, { kind: 'ruleset' });
    const criticals = hits.map((hit) => hit.critical).sort();
    assert.deepEqual(criticals, ['github.com', 'google.com']);
  });

  it('does not flag unrelated legitimate entries', () => {
    const domainset = [
      'google.com.hk',
      'notgoogle.com',
      'github.com.cn',
      'openai.com.example',
      '.googleapis.com',
      'accounts.google.com.evil.test',
    ].join('\n');
    const hits = findPoisonHits(domainset, { kind: 'domainset' });
    assert.equal(hits.length, 0);
  });

  it('flags parent suffix rules that would capture a critical domain', () => {
    const hits = findPoisonHits('.com\n', { kind: 'domainset' });
    assert.ok(hits.some((hit) => hit.critical === 'google.com'));
  });
});

describe('required files and floors', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'surge-validate-'));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('fails when a required file is missing or empty', async () => {
    await writeValidFixture(dir);
    await writeRel(dir, 'loyalsoldier/direct.txt', '');
    const { errors } = await checkRequiredFiles(dir);
    assert.ok(errors.some((error) => error.includes('loyalsoldier/direct.txt')));
  });

  it('fails when a required file is below its line floor', async () => {
    await writeValidFixture(dir);
    await writeRel(dir, 'metacubex/google.list', 'DOMAIN-SUFFIX,example.com\n');
    const { errors } = await checkRequiredFiles(dir);
    assert.ok(errors.some((error) => error.includes('metacubex/google.list')));
  });

  it('requires the new Shadowrocket ruleset files', async () => {
    await writeValidFixture(dir);
    await writeRel(dir, 'loyalsoldier/reject.txt', '');
    const { errors } = await checkRequiredFiles(dir);
    assert.ok(errors.some((error) => error.includes('loyalsoldier/reject.txt')));
  });
});

describe('line-count anomaly detection', () => {
  it('fails on a drop greater than 35%', () => {
    const current = Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, 100]));
    const previous = {
      files: Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, { nonempty_lines: 200 }])),
    };
    const errors = compareLineCounts(current, previous);
    assert.ok(errors.length > 0);
    assert.ok(errors[0].includes('dropped'));
  });

  it('fails on a surge greater than 100%', () => {
    const current = Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, 250]));
    const previous = {
      files: Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, { nonempty_lines: 100 }])),
    };
    const errors = compareLineCounts(current, previous);
    assert.ok(errors.length > 0);
    assert.ok(errors[0].includes('surged'));
  });

  it('passes when counts stay within thresholds', () => {
    const current = Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, 90]));
    const previous = {
      files: Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, { nonempty_lines: 100 }])),
    };
    assert.deepEqual(compareLineCounts(current, previous), []);
  });

  it('skips files that are not yet present in the previous live manifest', () => {
    const current = Object.fromEntries(CORE_DELTA_FILES.map((file) => [file, 90]));
    const previous = {
      files: {
        'List/domainset/reject.conf': { nonempty_lines: 100 },
        'loyalsoldier/direct.txt': { nonempty_lines: 100 },
      },
    };
    assert.deepEqual(compareLineCounts(current, previous), []);
  });
});

describe('end-to-end validator', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'surge-e2e-'));
    await writeValidFixture(dir);
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('passes a clean fixture and skips delta when live manifest is unreachable', async () => {
    const errors = await validateDist({
      dist: dir,
      manifestUrl: 'http://127.0.0.1:1/manifest.json',
      skipDelta: false,
    });
    assert.deepEqual(errors, []);
  });

  it('fails when a direct ruleset contains a critical domain', async () => {
    await writeRel(dir, 'List/non_ip/direct.conf', `${'DOMAIN-SUFFIX,lan\n'.repeat(60)}DOMAIN-SUFFIX,google.com\n`);
    const errors = await checkPoison(dir);
    assert.ok(errors.some((error) => error.includes('google.com')));
  });

  it('fails when Loyalsoldier reject or private lists poison a critical domain', async () => {
    await writeValidFixture(dir);
    await writeRel(dir, 'loyalsoldier/reject.txt', `${'.ads.example\n'.repeat(20)}.google.com\n`);
    await writeRel(dir, 'loyalsoldier/private.txt', `${'.lan.example\n'.repeat(20)}github.com\n`);
    const errors = await checkPoison(dir);
    assert.ok(errors.some((error) => error.includes('loyalsoldier/reject.txt') && error.includes('google.com')));
    assert.ok(errors.some((error) => error.includes('loyalsoldier/private.txt') && error.includes('github.com')));
  });
});
