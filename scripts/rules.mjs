/**
 * Shared Surge / domainset parsing helpers used by the validator and tests.
 */

export const CRITICAL_DOMAINS = [
  'google.com',
  'github.com',
  'chatgpt.com',
  'openai.com',
  'claude.ai',
  'anthropic.com',
  'youtube.com',
  'x.com',
  'twitter.com',
];

export function isCommentOrEmpty(line) {
  const trimmed = line.trim();
  return (
    trimmed === '' ||
    trimmed.startsWith('#') ||
    trimmed.startsWith(';') ||
    trimmed.startsWith('//')
  );
}

export function countNonEmptyLines(text) {
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() !== '') count += 1;
  }
  return count;
}

export function countRuleLines(text) {
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!isCommentOrEmpty(line)) count += 1;
  }
  return count;
}

function normalizeDomain(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
}

/**
 * True when `ruleDomain` would match `critical` as an exact host or as a
 * parent suffix (google.com matches www.google.com; com matches google.com).
 * Unrelated hosts such as google.com.hk or notgoogle.com do not match.
 */
export function domainSuffixMatches(ruleDomain, critical) {
  const rule = normalizeDomain(ruleDomain);
  const host = normalizeDomain(critical);
  if (!rule || !host) return false;
  return host === rule || host.endsWith(`.${rule}`);
}

export function exactDomainMatches(ruleDomain, critical) {
  return normalizeDomain(ruleDomain) === normalizeDomain(critical);
}

/**
 * Extract domain rules that can poison a critical overseas domain.
 * Only exact DOMAIN, DOMAIN-SUFFIX, and DOMAIN-SET entries are considered.
 * DOMAIN-KEYWORD, URL-REGEX, IP rules, and comments are ignored.
 */
export function findPoisonHits(text, { kind }) {
  const hits = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (isCommentOrEmpty(raw)) continue;
    const line = raw.trim();

    if (kind === 'domainset') {
      const suffix = line.startsWith('.');
      for (const critical of CRITICAL_DOMAINS) {
        const matched = suffix
          ? domainSuffixMatches(line, critical)
          : exactDomainMatches(line, critical);
        if (matched) {
          hits.push({ line: i + 1, rule: line, critical, type: suffix ? 'domainset-suffix' : 'domainset-exact' });
        }
      }
      continue;
    }

    const parts = line.split(',').map((part) => part.trim());
    if (parts.length < 2) {
      // Bare domainset-style line inside a mixed file.
      const suffix = line.startsWith('.');
      for (const critical of CRITICAL_DOMAINS) {
        const matched = suffix
          ? domainSuffixMatches(line, critical)
          : exactDomainMatches(line, critical);
        if (matched) {
          hits.push({ line: i + 1, rule: line, critical, type: suffix ? 'domainset-suffix' : 'domainset-exact' });
        }
      }
      continue;
    }

    const type = parts[0].toUpperCase();
    const value = parts[1];
    if (type === 'DOMAIN') {
      for (const critical of CRITICAL_DOMAINS) {
        if (exactDomainMatches(value, critical)) {
          hits.push({ line: i + 1, rule: line, critical, type: 'DOMAIN' });
        }
      }
    } else if (type === 'DOMAIN-SUFFIX') {
      for (const critical of CRITICAL_DOMAINS) {
        if (domainSuffixMatches(value, critical)) {
          hits.push({ line: i + 1, rule: line, critical, type: 'DOMAIN-SUFFIX' });
        }
      }
    }
  }

  return hits;
}

export function classifyRuleset(relativePath) {
  const normalized = relativePath.replaceAll('\\', '/');
  if (
    normalized.startsWith('List/domainset/') ||
    (
      normalized.startsWith('loyalsoldier/') &&
      !normalized.startsWith('loyalsoldier/ruleset/') &&
      normalized.endsWith('.txt')
    )
  ) {
    return 'domainset';
  }
  return 'ruleset';
}
