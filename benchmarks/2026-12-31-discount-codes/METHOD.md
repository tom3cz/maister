# Method, and how to add a tool

## The test

1. Each run gets a fresh copy of `task/project` (a small shop: carts, invoices, CSV, CLI) and the text of `task/ticket.md`.
2. OpenCode runs in folders of its own, with web search and web fetch denied. Your OpenCode settings are not used.
3. A script answers questions as a person who takes the recommended option.
4. When the tool is done, `score.py` copies the project and runs:
   - `task/hidden-tests/hidden.test.mjs`: 21 tests of what the ticket states (T) and 8 of what only `CONVENTIONS.md` states (C), such as no discount on gift cards;
   - `task/hidden-tests/old.test.mjs`: three old tests that must still pass;
   - the broken-file check: `show` with an unreadable `data/discounts.json`, for a cart without and with a code.
5. Tokens come from OpenCode's own record of every model call, subagents included.

The hidden tests pass on `task/reference` (29 of 29) and fail on the untouched project (0 of 29). The models are not told about them, and `setup.sh` does not copy them to the work folder.

## Versions

OpenCode 2.5.1, Claude Code 2.1.358 (OpenCode reaches Haiku through it), Node 24.21.0, Maister 3.1.0 converted for OpenCode V2 (`tools/maister3-3.1.0.tar.gz`), OpenSpec 2.5.0.

## Run it

You need OpenCode, Node, Python 3 and a signed-in `claude`. The runs use your Claude subscription. No credential is copied.

```bash
cd benchmarks/2026-12-31-discount-codes
./setup.sh /tmp/bench-work                       # a new folder outside the repository
./run.sh /tmp/bench-work 20 plain-4 quick-5      # minutes per run, then run ids: <arm>-<number>
python3 score.py /tmp/bench-work --save          # --save copies numbers and code into results/
```

- Use new numbers, because `-1` to `-3` and `quick-4` exist. At most four runs at a time.
- Allow 75 minutes for `full`; 20 were enough for the others so far.
- Progress is in `<work folder>/logs/<run>.log`.

## Superpowers

The arm `superpowers` is prepared but **has never been run**. Superpowers 7.1.0 documents OpenCode V2 support from 2.0.4.

```bash
SUPERPOWERS=v7.1.0 ./setup.sh /tmp/bench-sp      # also downloads Superpowers at that tag
./run.sh /tmp/bench-sp 40 superpowers-1
python3 score.py /tmp/bench-sp --save
```

Look at the first run before you repeat it:

- Superpowers asks for approval in plain text, not in a question form. The script answers "Yes, go on with your recommendation." up to six times, and only until `src/discounts.mjs` exists. Check in the log that it did not stop halfway.
- It may work in a separate git worktree or branch. `score.py` looks only at the project folder, so a result of 0 of 29 can mean the code is elsewhere.
- It is a plugin with code of its own, and it runs with your user's rights.

Run `plain` again on the same day. If its numbers differ much from RESULTS.md, compare only runs of that day.

## Another tool

Add an entry to `kit/arms.json`, then run `setup.sh` again:

| Field | Meaning |
|---|---|
| `steps` | what is sent, one after the other: `text`, optionally with `command` or `skill`; `$TICKET` is the task |
| `quietSeconds` | how long nothing may happen before a step counts as over (default 20) |
| `nudges`, `nudgeText`, `until` | how often to say "Go on." while the file in `until` does not exist |
| `plugins` | OpenCode plugins; `$WORK` is the work folder |
| `maister3`, `openspec` | install that tool for the arm |

`quickreview` (`/maister3-quick-dev`, then `/maister3-reviews-code-risk`, then fixes) is also prepared and has never been run. It tests whether one review gives most of what the full workflow found.

## Keep it fair

- Same ticket, project, model and OpenCode version for every arm.
- Do not change the hidden tests for one tool. If a test turns out wrong, correct it and score every run again.
- At least three runs per arm. Differences as small as the one between `plain` and `quick` may be chance.
- For a second round, use a vaguer task with more hidden dependencies, so that a plain prompt starts to fail.
