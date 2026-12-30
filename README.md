# surge-rules

Self-hosted Surge ruleset mirror for [rules.xwvike.com](https://rules.xwvike.com).

GitHub Actions rebuilds the site every day, validates the output, and deploys `dist/` to GitHub Pages.

## Hosted paths

- `/List/domainset/*` — SukkaW DOMAIN-SET files
- `/List/non_ip/*` — SukkaW non-IP RULE-SET files
- `/List/ip/*` — SukkaW IP RULE-SET files
- `/metacubex/google.list`
- `/metacubex/youtube.list`
- `/metacubex/google-gemini.list`
- `/metacubex/spotify.list`
- `/loyalsoldier/direct.txt`
- `/loyalsoldier/private.txt`
- `/loyalsoldier/reject.txt`
- `/loyalsoldier/icloud.txt`
- `/loyalsoldier/apple.txt`
- `/loyalsoldier/proxy.txt`
- `/loyalsoldier/ruleset/telegramcidr.txt`
- `/loyalsoldier/ruleset/cncidr.txt`
- `/manifest.json` — build timestamp, upstream SHAs, and per-file non-empty line counts
- `/` — index of hosted paths and build info

## Schedule

The workflow runs at `0 20 * * *` UTC (04:00 UTC+8), on every push to `main`, and on manual `workflow_dispatch`.

## Upstreams

| Source | Ref | What is published |
| --- | --- | --- |
| [SukkaW/Surge](https://github.com/SukkaW/Surge) | default branch `master` | Built with the Node/pnpm versions declared by that repo; `List/{domainset,non_ip,ip}` copied unchanged |
| [MetaCubeX/meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat) | `meta`, `geo/geosite/classical/` | `google.list`, `youtube.list`, `google-gemini.list`, `spotify.list` |
| [Loyalsoldier/surge-rules](https://github.com/Loyalsoldier/surge-rules) | `release` | `direct.txt`, `private.txt`, `reject.txt`, `icloud.txt`, `apple.txt`, `proxy.txt`, `ruleset/telegramcidr.txt`, `ruleset/cncidr.txt` |

## Validation gate

Deploy happens only after `scripts/validate.mjs` succeeds:

1. Required files exist, contain active rules (not comments only), and meet minimum non-empty line floors.
2. Core file line counts are compared with the live `https://rules.xwvike.com/manifest.json` when that URL returns HTTP 200. A drop greater than 35% or a surge greater than 100% (with at least 20 lines of absolute change) fails the build. Files that are not yet present in the previous live manifest are skipped, so a first rollout of newly hosted paths can pass without `skip_delta_check`. The comparison is also skipped on the first bootstrap, when the live manifest is unreachable, or when a manual run sets `skip_delta_check`.
3. Direct and reject rulesets (`/loyalsoldier/direct.txt`, `/loyalsoldier/private.txt`, `/loyalsoldier/reject.txt`, plus SukkaW `direct*` / `domestic*` / `lan*` / `my_direct*` / `my_reject*` / `reject*` files under `/List/domainset/` and `/List/non_ip/`) are scanned for critical overseas domains: `google.com`, `github.com`, `chatgpt.com`, `openai.com`, `claude.ai`, `anthropic.com`, `youtube.com`, `x.com`, `twitter.com`. Exact `DOMAIN`, `DOMAIN-SUFFIX`, and DOMAIN-SET entries are checked. Comments, keywords, and unrelated hosts are ignored.

A validation failure exits non-zero before the Pages artifact is uploaded, so the live site stays unchanged.

## Manual override

In GitHub: **Actions → Build and deploy Surge rules → Run workflow**, then enable **Skip line-count comparison against the live manifest** if a legitimate upstream change trips the delta check.

## Local commands

SukkaW/Surge currently requires Node 26 and pnpm 12. The build script reads those versions from the upstream repo.

```bash
npm test
npm run build
npm run validate
```

## GitHub Pages setup

The deploy workflow enables GitHub Pages with the `workflow` build type, publishes `dist/`, and sets the custom domain `rules.xwvike.com`. The build writes `dist/CNAME` on every deploy. HTTPS enforcement is turned on once GitHub has issued the certificate.
