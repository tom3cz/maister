# Results: discount codes, 2026-12-31

All runs on Claude Haiku (`claude-agent/haiku`) in OpenCode 2.5.1. How they were made: [METHOD.md](METHOD.md).

## Summary

- Every tool solved the task: 29 of 29 hidden tests in every run.
- Full Maister used about 28 times the fresh tokens, 100 times the cached tokens and 14 times the output of a plain prompt.
- Only full Maister handled an unreadable codes file. The nine other runs crash on every `show` in that case.
- `/maister3-quick-dev` cost about the same as a plain prompt.

## Averages

| Arm | Runs | Hidden tests | Model calls | Fresh input | Cached input | Output | Minutes | Broken codes file, cart without a code |
|---|---|---|---|---|---|---|---|---|
| Plain prompt | 3 | 29/29 each | 12 | 45k | 0.38M | 28k | 1.9 | crashes |
| `/maister3-quick-dev` | 3 | 29/29 each | 8 | 45k | 0.25M | 24k | 1.6 | crashes |
| OpenSpec 2.5.0 (propose + apply) | 3 | 29/29 each | 25 | 74k | 1.21M | 39k | 3.4 | crashes |
| Full `/maister3-development` | 1 | 29/29 | 346 | 1,242k | 38.76M | 394k | 30.0 | works |

Fresh input = input + cache writes. Output includes reasoning. The three old tests still pass in every run.

## Each run

| Run | Calls | Fresh | Cached | Output | Minutes | Questions asked | Own tests | Test lines added |
|---|---|---|---|---|---|---|---|---|
| plain-1 | 15 | 50k | 0.49M | 29.3k | 2.0 | 0 | 21 | 129 |
| plain-2 | 12 | 45k | 0.39M | 29.8k | 2.0 | 0 | 18 | 112 |
| plain-3 | 10 | 39k | 0.27M | 24.1k | 1.6 | 0 | 20 | 144 |
| quick-1 | 8 | 46k | 0.24M | 24.3k | 1.6 | 0 | 18 | 115 |
| quick-2 | 7 | 48k | 0.20M | 26.9k | 1.8 | 0 | 21 | 134 |
| quick-3 | 10 | 41k | 0.32M | 20.1k | 1.4 | 0 | 15 | 101 |
| quick-4 (kit check, not in the averages) | 8 | 49k | 0.24M | 28.4k | 1.9 | 0 | 16 | – |
| openspec-1 | 24 | 77k | 1.19M | 42.3k | 3.5 | 0 | 29 | 228 |
| openspec-2 | 27 | 76k | 1.34M | 39.5k | 3.5 | 0 | 22 | 144 |
| openspec-3 | 23 | 70k | 1.10M | 34.9k | 3.1 | 0 | 25 | 142 |
| full-1 | 346 | 1,242k | 38.76M | 394.3k | 30.0 | 10 | 31 | 251 |

## What the full run found

Its code risk review reported that an unreadable `data/discounts.json` broke every command, carts without a code included. It was fixed in two steps and re-checked. The other findings were informational and stayed open. Reports: `results/maister-full-reports/`.

## What these numbers do not show

- **Quality is at its ceiling.** The task is well described, and a plain prompt already gets everything right. The hidden tests cannot show a tool being better. A harder, vaguer task is needed for that.
- The broken-file check was added **after** the runs, because Maister's report pointed to it. It favours Maister by its origin.
- Full Maister ran once. One task, one small JavaScript project, one model. Qwen may behave differently.
- The arms ran at the same time on one laptop, so minutes are approximate. Tokens are not affected.
- Nobody read the specifications or plans: the script took the recommended answer every time.

## Corrections made on the way

- The first start measured nothing: Haiku was not connected in the new folders. Those runs were deleted.
- Hidden test C06 first demanded `undefined` for "no code". `null` is as good, and the task does not say which. The test was corrected and every run scored again. Before that, openspec-1 had 28 of 29.

## Files

- `results/usage/<run>.calls.csv`: every model call, with its session and agent.
- `results/usage/<run>.json` and `.totals.json`: time, questions and token sums.
- `results/code/<run>.patch`: the code each run wrote, against `task/project`.
- `results/openspec-1-changes/`, `results/maister-full-reports/`: the documents the tools wrote.
