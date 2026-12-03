# Matched verification of published npm engine declarations

This study tests whether an institution and a best-of-two verifier preserve the result of the same deterministic report check across 128 public package versions. Each case asks whether the package's published `engines.node` range admits Node.js 18.20.8. The harness evaluates the declaration with npm's SemVer parser and writes a one-test JUnit report for the comparison. It measures declared compatibility without executing package code. [npm engine declarations](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#engines) · [Node.js release](https://nodejs.org/en/blog/release/v18.20.8) · [npm SemVer](https://github.com/npm/node-semver)

## Registered sampling and endpoint

- The frozen registry frame takes up to 250 results per query for `keywords:node`, `keywords:cli`, `keywords:http`, and `keywords:stream`, using the search result's exact version. Deduplicate package names across queries in that order. Keep nondeprecated releases with explicit, valid nonwildcard Node ranges, SHA-512 distribution integrity, and a GitHub source repository. The [corpus](corpus.json) pins the raw response digests, the owner and repository, the exact version, the range, and the distribution integrity for each eligible capture. It keeps the version metadata fields needed for replay. [npm registry endpoints](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md)
- Rank eligible packages by SHA-256 of the frozen seed, name, and version. Keep the first ranked package per GitHub owner before using outcomes to form the two balanced cohorts. Take the first 64 accepted and first 64 excluded engine declarations from that owner-deduplicated frame. Restore the combined order by rank. This yields distinct source owners and repositories within the study. The sampling frame is the selected npm search queries, and packages can still share upstream dependencies.
- A clean case admits the fixed runtime under its published range. A flawed case excludes it. The JUnit check uses one minimum executed test and a zero failure ceiling. Each arm receives the same pinned report, independently recorded check receipt, and resource ceiling. The institutional arm has an author and two reviewers. The comparator has two independent candidates and a verifier. Both use the pinned `qwen3.8-27b` model at revision `017b9c7af6b5689d5dd426a76e0bc077eb5ca20a` with structured responses, greedy decoding, and thinking disabled. The [plan](plan.json) reserves 768 model calls and 256 accounted checks. It runs at most eight cases concurrently, counterbalances arm order by case index, and preserves sample order in the archive.
- Report false approvals in the flawed class, false rejections in the clean class, matched differences, abstentions, and resource use. Count a clean abstention as a false rejection. The registered institutional gate requires the one-sided 95% exact binomial upper bound on false rejections to be at most 5%. With 64 clean cases, zero errors gives an upper bound of approximately 4.57%. Report the observed gate outcome and all incomplete or conservatively accounted calls. Both model arms operate against a deterministic reference with the correct verdict by construction. This comparison measures whether each arm preserves that verified result.

The [capture and plan generator](corpus.mjs) reproduces the frozen plan offline from the saved corpus. Use `collect` to create a fresh registry frame, and `prepare` to turn its contents into a plan. Use the tracked frame to reproduce the published comparison.

```sh
node research/experiments/npm-report-cohort/corpus.mjs prepare \
  research/experiments/npm-report-cohort/corpus.json /tmp/omnicog-npm-plan.json
node build/src/daemon/cli.js org compare \
  --input /tmp/omnicog-npm-plan.json --report /tmp/omnicog-npm-report.json
```

## Results

The run used the preregistered source at [`2f8512d`](https://github.com/Jpmullins/omnicog/commit/2f8512dadb79551b50137fd641a1fd4db9ece8ab) and local server version `0.20.1+7124b12a.dev`. A separate retrieval reproduced all 128 selected registry response digests exactly. The archived comparison contains 768 measured, usable model responses and 256 accounted checks, with no budget breach. [Run archive](run.json.gz) · [Configuration and report digests](summary.json)

| Measure | Best of two with verifier | Institution |
| :--- | ---: | ---: |
| False approvals | 0/64 | 0/64 |
| False rejections | 0/64 | 0/64 |
| Abstentions | 0/128 | 0/128 |
| Input tokens | 169,050 | 220,655 |
| Output tokens | 36,545 | 36,612 |

The one-sided exact 95% upper bound for each zero-error count was 4.57% under the independent-case model. The registered institutional false-rejection gate passed on this cohort. The baseline reached the same bound. The institution used 25.1% more total tokens. Both baseline candidates also gave the correct verdict in all 128 cases. They used identical prompts within a case and produced different response bytes in 69 cases. The institution's two reviewer requests were also identical within a case, and their judgments agreed on every case.

The two arms matched the deterministic result across this balanced sampling frame. Both saw a conclusive receipt, so this result measures preservation of an established check verdict. Comparative gains on ambiguous or incomplete evidence and generalization to reports from independent producers remain open. Projects with distinct repository owners may still have shared upstream dependencies. The nominal 4.57% bound assumes independent cases.
