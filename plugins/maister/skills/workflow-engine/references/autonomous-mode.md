# Autonomous mode

The rules for a run started with `--autonomous` (or `--no-questions`) on Claude Code. An autonomous run takes the recommended answer at a checkpoint and in a step's questions, and asks the hard stops in § *Hard stops*. Every other rule of the workflow engine stands as written; this page names only what changes. Print a section with `reference --at="references/autonomous-mode.md § <heading>"`.

## The flag

- **Who reads it.** Only `/maister:development`, `/maister:quick-dev` and `/maister:quick-bugfix`. No other workflow takes the token.
- **The token.** `--autonomous` or its alias `--no-questions`, standalone, leading or trailing the arguments, outside any quoted span. A token inside quotes or in the middle of the description is part of the description and does not count.
- **Ambiguous.** A repeated token, or one that reads as part of the description, leaves the run interactive. Say so in one line, with the reason.
- **Stripped.** The token is removed before the description goes on, to the engine, to a delegate or to another skill.
- **Never inferred.** Not from the permission mode, a reminder, a compaction summary, the approval history or a prose request such as "just do it", and never added by the session itself.
- **Recorded.** The development freeze patch carries `orchestrator.options.autonomous`: `true` with the token, otherwise `false`.
- **On resume** the recorded value stands. `--autonomous` writes `true` and `--interactive` writes `false`, each with one `write-state` call after `resume-check` accepts the run. A decision already recorded is never rewritten, and a run left autonomous asks again from the next brief on.
- **The mode line.** Every start and every resume of an autonomous run tells the person one mode line, and a brief of an autonomous run prints `mode: autonomous` with the pointer to this page.

## Checkpoints

The engine decides, not the session. At a due gate of an autonomous run it records the gate's recommended option as `by: run` with `autonomous: true` and prints `decided:` in place of the question, only when all of these hold:

- the recommendation is a real option id of the gate, with effect `continue` and no `grants`;
- no stop risk is recorded and nothing is held;
- the definition has not drifted.

Every other case is asked as an interactive run asks it, after a `say:` line giving the reason: a granting continue, a stop, a revise, a null recommendation (the line reads "no option is recommended; the gate is asked as usual"), an unknown recommendation, a held choice.

A gate the project's `auto_continue` lists stays `by: config`; the autonomous path is tried only when config continued nothing.

## In-step questions

A question a node asks inside itself, or a delegate returns, and that has a recommended option takes it. Record `{question_id, answer, recommended, by: default, autonomous: true}`, and never `on_behalf_of`: nobody is answered for.

- **The one exception.** An autonomous run is the one exception to "A decision a delegate returns is asked" (`references/in-node-questions.md` § *In-node questions*), and only within § *Hard stops*. Every hard stop is asked, whoever returned it.
- **A classed question.** Where the policy classes questions (`classes_questions`), the classing route applies and no autonomous pick is sent: the writer drops `by: default` items for a classed id.
- **The verification stopping question** (`verification-fix-loop`, `verification-go-on`) is governed by § *Verification*, not by this section.
- **The brief** prints `asks (autonomous):` with the ids in place of `asks (in session)`.

## Verification

The open counts are the `open` field `runner-step` prints with `next: ask`; read them there.

- **Warnings only open.** Record no pick for the stopping question. `runner-step --answered` then lets the loop end `continue`, each warning stays a `tradeoff` risk, and the close lists the warnings, not a pick.
- **A test or check the change made fail.** A hard stop whatever its finding's severity (§ *Hard stops*): with one in the merged findings file's `failures.introduced`, the loop nobody answers ends `undecided`, as on master, and the checkpoint is asked. Failures the base has too do not count.
- **A critical issue open.** The stopping question is asked in session and the loop ends as the answer says. Only when nobody answers does it end `undecided`, with a stop risk, exactly as on master.
- **A critical finding to accept.** A finding question on a critical finding whose recommended answer is to accept the risk is asked, in the verification loop and in the spec audit; an accepted risk would otherwise carry a critical issue past the checkpoint. A recommended fix for a critical issue is still taken, since it leaves no critical open.
- **The inline route.** Where delegation is not `nested`, a run with warnings left ends `undecided` as on master and is asked at the verification checkpoint.
- **Breadth.** The verification summary recommends `continue-to-browser-checks` whenever the session has a browser tool, unless the run started with `--no-e2e` (`browser_tests: no`). The user-guide question keeps its own recommendation.

## Hard stops

Each is asked in session exactly as an interactive run asks it, recorded `by: operator`, with the mode staying on afterwards.

- A checkpoint whose recommended option grants a push or a pull request; a stop, a revise or no recommendation (a suite that did not run is one); a held choice.
- An in-step question with no recommendation, one whose recommended or default option stops the run, and one offering only `person_act` options.
- An implementation group question for a group already retried on a default answer in this attempt.
- A critical finding whose recommended answer is accepting the risk, in verification and in the spec audit.
- A verification loop the person must end because a critical issue is open, or because a test or check the change made fail is left, whatever its severity.
- The choice after a step's last attempt within its **recovery budget** fails (`brief: budget`; in verification, the failing tests re-run three times, `workflows/development.md` § `verification`). It is not the fix loop's **round budget**, which § *Verification* governs.
- The implementation runner's **model-budget** question, when a wave would pass the `budget` the project's config sets on the implementer's rungs (`<plugin root>/agents/implementation-runner.md` § *The model per group*). Always asked: autonomy never spends past a limit a person set.

These in-step stops are kept by this wording only. The writer has no check for them and no refusal code of its own.

## The close

Finalization's close carries an **Autonomous decisions** part listing what the run decided without asking (`workflows/development.md` § `finalization`). Print that section for its shape.

## What it is not

- Not the engine's autonomy policy ceiling (`orchestrator.options.ceiling`), which a project sets for driven runs and which this mode neither reads nor changes.
- Not a permission mode: a tool-permission prompt still stops the run until it is answered.
- Claude Code only. The Copilot build ships this page, but no brief, hook or skill passage reads the key there.
- Never a driven run: under a cockpit or dispatch driver the key does nothing.
