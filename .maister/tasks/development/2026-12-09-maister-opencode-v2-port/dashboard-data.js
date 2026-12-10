window.MAISTER_DATA = {
 "generated": "2026-12-10T15:06:12Z",
 "task": {
  "title": "Port the Maister plugin to OpenCode V2",
  "type": "development",
  "status": "stopped",
  "description": "Przekonwertuj maister plugin przeznaczony dla claude code na działający w pełni w OpenCode. Upewnij się że wszystki skrypty zostały dostosowane. Chcę równiez dostać jasną instrukcję co zostało zmienione i jak tego używać.",
  "path": ".maister/tasks/development/2026-12-09-maister-opencode-v2-port",
  "current_activity": null
 },
 "characteristics": {
  "has_reproducible_defect": false,
  "modifies_existing_code": true,
  "creates_new_entities": true,
  "involves_data_operations": true,
  "ui_heavy": false
 },
 "phases": [
  {
   "id": "intake",
   "name": "Intake",
   "icon_hint": "analysis",
   "status": "completed",
   "started": "2026-12-09T18:35:54Z",
   "completed": "2026-12-09T18:36:14Z",
   "skip_reason": null,
   "summary": "Design: the approved product brief from the product-design run is imported as analysis/design-context/brief.md; it carries the problem, the success criteria, the six user stories, the five design decisions and the sixteen-step feature specification in full. No mockup pages exist (the design settles behaviour, rules and wording), so there is no design index. The project has no .maister/docs/ index, so no project documentation paths are recorded. No research, architecture or context pack was named.",
   "headline": "The approved OpenCode V2 product brief is brought in as this run's design; no mockups (the design has nothing on screen), no research, no project docs index.",
   "decisions": [],
   "risks": [],
   "artifacts": [
    {
     "path": "analysis/design-context/brief.md",
     "role": "evidence"
    }
   ],
   "absent": [
    {
     "artifact": "research_context",
     "path": "analysis/research-context",
     "reason": "No research task was named."
    },
    {
     "artifact": "work_context",
     "path": "analysis/work-context",
     "reason": "No context pack was named."
    },
    {
     "artifact": "design_index",
     "path": "analysis/design-context/INDEX.md",
     "reason": "No mockup page was imported and no design-tool link recorded: the product design drew no screens."
    },
    {
     "artifact": "architecture_context",
     "path": "analysis/architecture-context",
     "reason": "No architecture was supplied."
    }
   ],
   "gate": null
  },
  {
   "id": "codebase-analysis",
   "name": "Codebase analysis",
   "icon_hint": "analysis",
   "status": "completed",
   "started": "2026-12-09T18:36:15Z",
   "completed": "2026-12-09T18:54:23Z",
   "skip_reason": null,
   "summary": "The Copilot variant shows every seam OpenCode needs. Host awareness is one marker (lib/host.mjs SHIPPED_HOST) and one list (graph.mjs:133 HOSTS), fanning out into a dozen host-keyed maps and about ten binary === 'copilot' branches that hand a new host Claude's behaviour (nested delegation, previews, Claude models, Claude's 2.x install line). The bash build and the stdin hooks cannot be reused as they are: the OpenCode build is new Node code in platforms/opencode/ borrowing the host-neutral steps, and the hooks' logic must be exported as pure functions the in-process plugin imports. The checkpoint call (checkpoint.mjs callOf) already has OpenCode's question shape minus previews and multiSelect. 58 files found; complex, medium-high risk. Clarifications: the earlier OpenCode converter branches are ignored, and instead of an edition check the install script removes any previous Maister version before installing the new one.",
   "headline": "OpenCode fits Copilot's generated-host pattern, but a Node build, maister- names, an in-process plugin and ~37 engine host branches (many silently Claude-default) must each gain an explicit opencode decision",
   "decisions": [
    {
     "decision": "Ignore the earlier OpenCode converter branches; build only from the approved design and the Copilot pattern",
     "by": "operator",
     "question_id": "clarifications-prior-work",
     "question": "What should this run do with the earlier OpenCode converter branches?",
     "answer": "Ignore it",
     "chosen": [
      "ignore"
     ],
     "recommended": "Borrow from it, leave the branches alone",
     "as_recommended": false,
     "via": "terminal"
    },
    {
     "decision": "No edition check on OpenCode; the install script removes any previous Maister version before installing the new one",
     "by": "operator",
     "question_id": "clarifications-editions",
     "question": "What should the OpenCode plugin do about the edition check?",
     "answer": "No check, installation script at the end will be responsible for removing previous version and installing new one",
     "recommended": "Check OpenCode's own plugin list",
     "as_recommended": false,
     "via": "terminal"
    },
    {
     "decision": "The plugin entry is a zero-dependency .mjs module importing only @opencode/plugin",
     "by": "run",
     "rationale": "the plugin-authoring rule that hooks are zero-dependency Node .mjs, and OpenCode 2.3.2 supplying @opencode/plugin itself; .gitattributes forces LF on .mjs but not .ts",
     "question_id": "clarifications-plugin-entry"
    },
    {
     "decision": "Scripts find the plugin root from their own module location, never CLAUDE_PLUGIN_ROOT",
     "by": "run",
     "rationale": "the existing hooks already fall back to import.meta.url (pattern-mining finding on skill-invocation-reminder.mjs)",
     "question_id": "clarifications-plugin-root"
    },
    {
     "decision": "A 2.x task directory resumed on OpenCode is refused with a line pointing to finishing it on Claude Code or Copilot with Maister 2.x",
     "by": "run",
     "rationale": "no 2.x OpenCode build ever existed (resume-check.mjs INSTALL_2X has only claude and copilot), so nowhere else can finish it",
     "question_id": "clarifications-2x-line"
    },
    {
     "decision": "The OpenCode build script is Node, runnable without bash",
     "by": "run",
     "rationale": "the approved specification's step 1 (Node.js 20 and no bash)",
     "question_id": "clarifications-build-language"
    },
    {
     "decision": "The models OpenCode offers, for the set-model check, come from OpenCode's own models command",
     "by": "run",
     "rationale": "the installed OpenCode 2.3.2 CLI has an `opencode models` subcommand that lists available models",
     "question_id": "clarifications-model-list"
    }
   ],
   "risks": [
    {
     "risk": "The question hand-over and the record of who answered need OpenCode hooks that run before and after the question tool and can replace its arguments; that has not been shown at runtime.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "About 37 edits land in engine code Claude Code and Copilot share, so a slip changes their behaviour, and interface.json changes (additively).",
     "tag": "later",
     "change": "the full test suite and the Copilot build compared before and after",
     "step": "verification",
     "step_title": "Verification"
    },
    {
     "risk": "Every ?? claude fallback and binary === 'copilot' branch passes silently on an opencode run, so a missed site shows only as wrong behaviour (nested delegation, previews, Claude install line, Claude actor label).",
     "tag": "later",
     "change": "the plan lists every branch site and a test per map that an opencode entry exists",
     "step": "planning",
     "step_title": "Implementation planning"
    },
    {
     "risk": "Windows CI builds without make, so the OpenCode build and its test variant need their own steps there.",
     "tag": "later",
     "change": "the plan adds the OpenCode build to the Windows CI job",
     "step": "planning",
     "step_title": "Implementation planning"
    }
   ],
   "artifacts": [
    {
     "path": "analysis/codebase-analysis.md",
     "role": "primary"
    },
    {
     "path": "analysis/clarifications.md",
     "role": "review"
    }
   ],
   "gate": null
  },
  {
   "id": "gap-analysis",
   "name": "Gap analysis",
   "icon_hint": "analysis",
   "status": "completed",
   "started": "2026-12-09T18:54:23Z",
   "completed": "2026-12-09T19:16:38Z",
   "skip_reason": null,
   "summary": "Gaps: no OpenCode build, plugin, install script, tests, CI steps or guide; the engine knows only claude and copilot, with 17 binary or Claude-default sites (delegation, picker, models, 2.x line, labels, CLAUDE_* variables incl. CLAUDE_CODE_SESSION_ID and CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH); the hooks export nothing; the guard's own-agent prefix misses maister- names. Optional stretches: no reproducible defect, so no failing test first; not UI-heavy and nothing on screen, so no mockups (mockups_needed false because the task is not UI-heavy); browser checks seeded off; user documentation seeded on, since the task creates new parts. Eleven scope decisions answered (see decisions); scope not widened. Risk high.",
   "headline": "Nothing for OpenCode exists yet: 15 of the brief's 16 steps are missing, and about 37 shared engine sites need an explicit opencode answer, the largest part being the host branches that default to Claude.",
   "decisions": [
    {
     "decision": "No special handling of Claude Code's Maister copy; the work targets a working OpenCode plugin and the install removes only an earlier OpenCode Maister",
     "by": "operator",
     "question_id": "scope-claude-copy",
     "question": "OpenCode also loads Claude Code's skill folder, where Claude Code's Maister is installed; what should happen?",
     "answer": "I don't observe such behaviour, work preparing it for OpenCode, don't think about Claude Code, I want to have working plugin in OpenCode",
     "recommended": "Keep it; the OpenCode plugin hides Claude's Maister skills",
     "as_recommended": false,
     "via": "terminal"
    },
    {
     "decision": "Per-step models kept on OpenCode through hidden agent copies registered by the plugin",
     "by": "operator",
     "question_id": "models-per-step",
     "question": "Keep per-step models on OpenCode?",
     "answer": "Keep them via hidden agent copies",
     "chosen": [
      "hidden-copies"
     ],
     "recommended": "Keep them via hidden agent copies",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Tier table as on Claude Code: reviews and spec audit on deep, implementer up to deep",
     "by": "operator",
     "question_id": "opencode-tier-table",
     "question": "Once you set a tier model, which agents follow it?",
     "answer": "As on Claude Code",
     "chosen": [
      "as-claude"
     ],
     "recommended": "As on Claude Code",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Internal skills: whatever works most reliably — hidden only if a hidden skill still loads by name, otherwise listed and described as internal",
     "by": "operator",
     "question_id": "machinery-skills-hidden",
     "question": "Hide the six internal skills on OpenCode?",
     "answer": "Do what ensure that maister will work better",
     "recommended": "Hide only if a hidden skill still loads by name",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "The guard works on Windows and Linux: on OpenCode it also refuses the PowerShell and cmd forms of the data-loss commands",
     "by": "operator",
     "question_id": "guard-windows-shell",
     "question": "Extend the guard to PowerShell and cmd forms on OpenCode?",
     "answer": "It should work properly both on windows and linux",
     "recommended": "Also refuse the PowerShell and cmd forms",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Quick-plan and quick-bugfix draft without editing, then ask approval with the question tool",
     "by": "operator",
     "question_id": "plan-without-plan-mode",
     "question": "How should quick-plan and quick-bugfix plan on OpenCode?",
     "answer": "Draft without editing, then ask approval",
     "chosen": [
      "draft-then-ask"
     ],
     "recommended": "Draft without editing, then ask approval",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "The install script also has a remove mode, named in the guide when OpenCode's own removal does not work",
     "by": "operator",
     "question_id": "remove-fallback",
     "question": "How do you remove Maister if OpenCode's removal doesn't?",
     "answer": "The install script also has a remove mode",
     "chosen": [
      "remove-mode"
     ],
     "recommended": "The install script also has a remove mode",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Hook logic moved into exported functions both the hook scripts and the OpenCode plugin import",
     "by": "operator",
     "question_id": "hook-logic-sharing",
     "question": "How does the OpenCode plugin reuse the hook logic?",
     "answer": "Shared exported functions",
     "chosen": [
      "shared-functions"
     ],
     "recommended": "Shared exported functions",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "OpenCode wording lives in the OpenCode build's rewrites and the engine's printed output; source markdown untouched",
     "by": "operator",
     "question_id": "opencode-prose-place",
     "question": "Where does the OpenCode-specific wording live?",
     "answer": "In the OpenCode build's rewrites and the engine's output",
     "chosen": [
      "build-and-engine"
     ],
     "recommended": "In the OpenCode build's rewrites and the engine's output",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "The plugin sets a Maister session id for every shell the session starts",
     "by": "operator",
     "question_id": "session-id-source",
     "question": "What identifies an OpenCode session?",
     "answer": "The plugin sets a Maister session id",
     "chosen": [
      "plugin-session-id"
     ],
     "recommended": "The plugin sets a Maister session id",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "The build writes its own absolute path wherever the source names the plugin root",
     "by": "operator",
     "question_id": "script-path-in-prose",
     "question": "How does the OpenCode build name the scripts' location?",
     "answer": "The build writes its own absolute path",
     "chosen": [
      "absolute-path"
     ],
     "recommended": "The build writes its own absolute path",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "The six skills marked user-invocable: false get no OpenCode command",
     "by": "run",
     "rationale": "source frontmatter of plugins/maister/skills/*/SKILL.md",
     "question_id": "machinery-skill-set"
    },
    {
     "decision": "The plugin registers Maister's skills, agents and commands itself, never as folder entries in OpenCode's configuration",
     "by": "run",
     "rationale": "brief step 2: removal leaves nothing behind",
     "question_id": "registration-by-plugin"
    },
    {
     "decision": "Effort is not sent on OpenCode; a reasoning level is the model's #variant",
     "by": "run",
     "rationale": "brief step 7; OpenCode's agent format has no effort field",
     "question_id": "effort-on-opencode"
    },
    {
     "decision": "Copilot's markdown output stays byte-identical; shared .mjs and interface.json differ only by OpenCode additions, every Copilot test unchanged",
     "by": "run",
     "rationale": "brief step 12 and the scope answer keeping Claude Code and Copilot",
     "question_id": "copilot-unchanged-meaning"
    },
    {
     "decision": "Tool renames: AskUserQuestion->question, Task->subagent, Bash->shell, WebSearch/WebFetch->websearch/webfetch, Explore->explore",
     "by": "run",
     "rationale": "brief steps 5, 6 and 14 and OpenCode V2's tools page",
     "question_id": "tool-renames"
    },
    {
     "decision": "The engine records the printed question and who answered on OpenCode too",
     "by": "run",
     "rationale": "brief step 10",
     "question_id": "answer-record-on-opencode"
    },
    {
     "decision": "A step waits for each background subagent's completion before reading its output",
     "by": "run",
     "rationale": "brief step 5",
     "question_id": "wait-for-subagents"
    },
    {
     "decision": "The OpenCode build is built, validated and tested in the Linux and Windows CI jobs, never published",
     "by": "run",
     "rationale": "brief out-of-scope list and the codebase analysis's Windows CI finding",
     "question_id": "ci-scope"
    }
   ],
   "risks": [
    {
     "risk": "Five OpenCode 2.3.2 behaviours the plan relies on are unproven: registering skills, agents and commands from a plugin; loading a hidden skill by name; a model set per agent at registration; replacing the question tool's input before it runs; removing a local plugin entry.",
     "tag": "resolved",
     "change": null
    }
   ],
   "artifacts": [
    {
     "path": "analysis/gap-analysis.md",
     "role": "primary"
    },
    {
     "path": "analysis/scope-clarifications.md",
     "role": "review"
    }
   ],
   "gate": null
  },
  {
   "id": "gap-approval",
   "name": "Approve gap analysis",
   "icon_hint": "analysis",
   "status": "completed",
   "started": null,
   "completed": "2026-12-09T19:22:15Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "continue-past-analysis",
     "decision": "Continue to specification",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "tdd-red",
   "name": "Failing test",
   "icon_hint": "verify",
   "status": "skipped",
   "started": null,
   "completed": "2026-12-09T19:22:15Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "tdd-red-approval",
   "name": "Approve the failing test",
   "icon_hint": "verify",
   "status": "skipped",
   "started": null,
   "completed": "2026-12-09T19:22:16Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "ui-mockups",
   "name": "UI mockups",
   "icon_hint": "spec",
   "status": "skipped",
   "started": null,
   "completed": "2026-12-09T19:22:16Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "mockup-approval",
   "name": "Approve UI mockups",
   "icon_hint": "spec",
   "status": "skipped",
   "started": null,
   "completed": "2026-12-09T19:22:16Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "specification",
   "name": "Specification",
   "icon_hint": "spec",
   "status": "completed",
   "started": "2026-12-09T19:22:16Z",
   "completed": "2026-12-09T19:51:29Z",
   "skip_reason": null,
   "summary": "Specification: Maister on OpenCode V2 (implementation/spec.md), 23 requirements — 1-16 follow the brief's steps with this run's changes folded in, 17-23 cover quick-plan and quick-bugfix, exported hook logic, where OpenCode wording lives, the session id, the plugin-root path, CI and Claude Code/Copilot unchanged. All six user stories kept, confirmed. 13 reusable components (the host-neutral build steps ported, tools/interface.mjs, host marker and list, checkpoint callOf/answerLines, the inline delegation path, ask-record, subagents resolution, run-dirs, state-scan, hook logic, reference.mjs, the --variant lints, test helpers); 10 new (platforms/opencode/ build.mjs, plugin.mjs, jobs.mjs, install.mjs, passages.json, init-subagents.yml, README.md; lib/host-env.mjs; tests/opencode-lint.mjs and tests/engine/opencode-*.test.mjs; docs/opencode.md). The first task group is a spike that proves on the installed OpenCode 2.3.2 what the binary check could not show at runtime and records the exact hook names. Scope boundaries: no publishing, no in-app panel, no V1, no Polish guide, no nested subagents, no handling of Claude Code's own Maister copy, no behaviour change on Claude Code or Copilot.",
   "headline": "The spec makes OpenCode V2 a third generated host — Node build, one in-process plugin, Node install script, ~30 engine host sites taught opencode — with 23 requirements and Claude Code and Copilot unchanged.",
   "decisions": [
    {
     "decision": "OpenCode V2 as a third generated host: Node build in platforms/opencode/ into dist/opencode/, one in-process plugin, Node install script, an explicit opencode entry at every engine host site",
     "by": "run",
     "rationale": "the approved brief's build, install and hooks decisions, and the codebase and gap analyses' host-site list"
    },
    {
     "decision": "Registered agents carry no model; every model you set reaches an agent through a hidden copy maister-<agent>--<model slug>",
     "by": "run",
     "rationale": "OpenCode's subagent tool takes no model per call, so one mechanism covers tier, agent and step (your models-per-step answer)"
    },
    {
     "decision": "The plugin registers copies for every OpenCode model named in .maister/config.yml and in the frozen subagents blocks of unfinished runs; dispatch-model --host=opencode prints the agent id to dispatch",
     "by": "run",
     "rationale": "a run frozen before a config edit must still find its copies"
    },
    {
     "decision": "Model availability is checked once at the freeze through opencode models; unlisted models recorded in orchestrator.options.models_unavailable and warned about once",
     "by": "run",
     "rationale": "brief step 7's 'warned once' and the clarifications' model-list source"
    },
    {
     "decision": "The engine runs that check through the binary the plugin sets in MAISTER_OPENCODE_BIN, with no shell",
     "by": "run",
     "rationale": "Windows .cmd shims would otherwise need a shell, which the zero-shell rule forbids"
    },
    {
     "decision": "The build writes into a sibling temporary folder and renames it into place only after every check passes",
     "by": "run",
     "rationale": "brief step 1: never a half-converted tree"
    },
    {
     "decision": "Host-marked passages are resolved by a per-passage table, platforms/opencode/passages.json: question-shape passages keep the claude-code side, delegation and concurrency passages the copilot side; an unlisted passage stops the build",
     "by": "run",
     "rationale": "your answer that source markdown stays untouched (opencode-prose-place)"
    },
    {
     "decision": "Hook scripts export their pure functions and run their stdin entry only as the main module; the reminder texts stay in their own files",
     "by": "run",
     "rationale": "your hook-logic-sharing answer, and the gate-rule lint counts (8 full, 10 tail) stay as they are"
    },
    {
     "decision": "OpenCode's validate checks live in tests/opencode-lint.mjs",
     "by": "run",
     "rationale": "Windows CI has no make (ci-scope)"
    },
    {
     "decision": "On OpenCode the guard judges only maister-* agents, hidden copies included, and adds the PowerShell and cmd forms there only",
     "by": "run",
     "rationale": "your guard-windows-shell answer and brief step 9"
    },
    {
     "decision": "The OpenCode build keeps .claude-plugin/plugin.json",
     "by": "run",
     "rationale": "pluginName, shippedPluginName and tools/interface.mjs then work unchanged, as for the Copilot build"
    }
   ],
   "risks": [
    {
     "risk": "If OpenCode cannot register skills, agents and commands from a plugin at runtime, the planned install does not work; folder entries were ruled out.",
     "tag": "later",
     "change": "the first task group's spike proves registration on OpenCode 2.3.2, and the run stops to ask you if it fails",
     "step": "implementation",
     "step_title": "Implementation"
    },
    {
     "risk": "The question hand-over may not reach the question tool if OpenCode ignores a changed input before the call.",
     "tag": "later",
     "change": "the spike and verification exercise it; if it fails the hand-over fails open and the answer record still runs",
     "step": "verification",
     "step_title": "Verification"
    },
    {
     "risk": "The question tool's result shapes (an answer, a dismissal, an opencode run cancellation) are unobserved, so who answered could be misread.",
     "tag": "later",
     "change": "the spike records them and the OpenCode answer-reading tests pin them",
     "step": "implementation",
     "step_title": "Implementation"
    },
    {
     "risk": "A model setting edited mid-session and used by a new run names an agent copy the plugin has not registered until OpenCode restarts.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "The build refuses an output folder whose path holds a space, because the plugin root written into the text would not run from such a path — a boundary this specification drew without asking.",
     "tag": "open",
     "change": "quote the written path so a folder with spaces works"
    }
   ],
   "artifacts": [
    {
     "path": "implementation/spec.md",
     "html": "implementation/spec.html",
     "role": "primary"
    },
    {
     "path": "analysis/requirements.md",
     "role": "review"
    }
   ],
   "absent": [
    {
     "artifact": "technical_clarifications",
     "path": "analysis/technical-clarifications.md",
     "reason": "Every approach was settled by the brief, the clarifications, the scope decisions and the OpenCode 2.3.2 checks, so Part A asked nothing."
    }
   ],
   "gate": null
  },
  {
   "id": "spec-audit",
   "name": "Specification audit",
   "icon_hint": "verify",
   "status": "completed",
   "started": "2026-12-09T19:51:29Z",
   "completed": "2026-12-10T10:32:02Z",
   "skip_reason": null,
   "summary": "The verdict is non-compliant. The first audit raised 21 findings. The run applied the 20 with one clear fix, and finding 13 the way you decided (write the build path quoted). Those fixes changed requirements 2, 3, 13 and 21. One re-audit followed and confirmed all 21 resolved. It found 11 new findings, mostly introduced by the fixes: 1 high, 4 medium and 6 low. They were not fixed again and are open below. The high one is a check meant to protect the question-preview rewrite, which as written would stop every build. Finding 2 needs a choice from you: how the Windows cmd shell case is specified, because cmd does not honour single quotes around a path holding a space.",
   "headline": "The spec makes OpenCode V2 Maister's third generated host. The audit still finds it non-compliant: all 21 earlier findings are fixed, but 11 new ones remain open, 1 of them high.",
   "decisions": [
    {
     "decision": "The build writes its own absolute path single-quoted wherever it runs as a command, so a build folder whose path holds a space is accepted.",
     "by": "operator",
     "question_id": "spec-audit-findings-whitespace-build-path",
     "question": "The OpenCode build refuses an output folder whose path contains whitespace, a boundary the spec drew without asking.",
     "answer": "Write the path quoted",
     "recommended": "Keep the refusal",
     "as_recommended": false,
     "via": "terminal"
    }
   ],
   "risks": [
    {
     "risk": "As written, the check protecting the question-preview rewrite would stop every OpenCode build, because the source keeps the word 'preview' in text that rightly stays (new finding 1, high).",
     "tag": "open",
     "change": "Limit the check to kept rich picker passages. List the three unmarked lines that tell the session to write a preview as line rows with their rewrite. Add a build test that workflow-author's preview command survives."
    },
    {
     "risk": "You have not yet chosen how the Windows cmd case is specified: cmd does not treat single quotes as quoting, so the planned cmd test on a build folder with a space cannot pass (new finding 2).",
     "tag": "open",
     "change": "Either keep single quotes, test cmd on a folder without a space and say in the guide that such a folder needs bash, Git Bash or PowerShell; or write the path double-quoted and refuse a build path holding characters cmd treats specially."
    },
    {
     "risk": "How the quoted plugin root is written is not specified, so PowerShell could split a quoted root and the path after it into two arguments (new finding 3).",
     "tag": "open",
     "change": "Quote the whole path token, only when the root holds whitespace, only where it is a node argument; add the same rule to the session instructions and a build test."
    },
    {
     "risk": "Splitting a question set into several calls breaks the record of who answered, so a dismissed page could be recorded as answered by you (new finding 4).",
     "tag": "open",
     "change": "Merge each call's note into the record of the same question set; any dismissal makes the outcome none; mark used calls; add tests for two answered pages and for page 1 dismissed."
    },
    {
     "risk": "The absolute path the build writes could name its temporary staging folder instead of the final one (new finding 5).",
     "tag": "open",
     "change": "Every written absolute path is the final output folder; the build test checks that no shipped file holds the staging name."
    },
    {
     "risk": "Two OpenCode lint checks would fail on engine code that keeps Claude Code wording on purpose for the other hosts (new finding 6).",
     "tag": "open",
     "change": "Limit those two lint checks to shipped markdown, registry.json, the generated commands and the two rewritten reminder scripts."
    },
    {
     "risk": "The spec counts eight rich picker passages where there are fifteen, in eight files (new finding 7).",
     "tag": "open",
     "change": "Say the fifteen rich picker passages, in eight files."
    },
    {
     "risk": "Installing twice could reorder OpenCode's plugin list (new finding 8).",
     "tag": "open",
     "change": "The new entry takes the place of the first earlier Maister entry and an equal entry is left untouched; the install-twice test includes another plugin after Maister's."
    },
    {
     "risk": "The rich gate-question call in the workflow script has no row in the host-site list, so it could keep printing the Claude Code shape on OpenCode (new finding 9).",
     "tag": "open",
     "change": "Add a host-site row for that call: on OpenCode it prints the OpenCode question form and records the call."
    },
    {
     "risk": "The build test's shell checks do not say where each shell runs (new finding 10).",
     "tag": "open",
     "change": "Each shell's check runs where that shell exists and is skipped otherwise with one printed line; the Windows CI job runs all three."
    },
    {
     "risk": "Two configured models could give the same hidden agent copy name (new finding 11).",
     "tag": "open",
     "change": "Refuse a configuration naming two OpenCode models with the same copy name, naming both; add one model test."
    }
   ],
   "fixes": [
    {
     "finding": "1. Claude Code dispatch names and tool words printed by the engine",
     "change": "The engine prints OpenCode's dispatch names and tool words on the OpenCode host; tests added."
    },
    {
     "finding": "2. Three CLAUDE_* reference lines stop the build",
     "change": "The build rewrites the host variables named in references."
    },
    {
     "finding": "3. Promised wait and dismissal rules have no source",
     "change": "The plugin's session instructions and the reminder rewrites carry the wait and dismissal rules."
    },
    {
     "finding": "4. No survival check for the dispatch phrase and previews",
     "change": "The build checks that the dispatch-phrase and preview rewrites took effect."
    },
    {
     "finding": "5. A prose call that names no picker gets Copilot's shape",
     "change": "Every picker form defaults to the OpenCode question shape on OpenCode."
    },
    {
     "finding": "6. No rule for sets of more than four questions",
     "change": "A set of more than four questions is split into calls of at most four."
    },
    {
     "finding": "7. Hidden copies are taken from fewer sources than the engine",
     "change": "Hidden per-model agent copies are taken from every source the engine reads models from; test added."
    },
    {
     "finding": "8. Guard's fail-closed rule is too broad",
     "change": "The guard judges only shell commands run by Maister agents."
    },
    {
     "finding": "9. No fallback when the answer cannot be read",
     "change": "The answer record states what happens when the answer cannot be read."
    },
    {
     "finding": "10. Spike leaves out three facts",
     "change": "The first OpenCode check adds the three missing facts."
    },
    {
     "finding": "11. Preloaded skill dropped",
     "change": "Registration keeps an agent's preloaded skill; test added."
    },
    {
     "finding": "12. Every workflow and command missing from the success criteria",
     "change": "The success criteria and the by-hand test cover every workflow and command."
    },
    {
     "finding": "14. Install-line rewrite hits the 2.x fallback",
     "change": "The install-line rewrite leaves the 2.x fallback line alone."
    },
    {
     "finding": "15. Rename over an existing output folder",
     "change": "The build stages into a temporary folder and replaces an existing output safely."
    },
    {
     "finding": "16. Requirement 13 counts one hook",
     "change": "Requirement 13 names both hook scripts that are not carried over.",
     "requirement": [
      "13"
     ]
    },
    {
     "finding": "17. Requirement 3's nothing-shadows claim",
     "change": "Requirement 3 leaves a colliding name to OpenCode's resolution and has the plugin log it.",
     "requirement": [
      "3"
     ]
    },
    {
     "finding": "18. Entry whose folder is gone",
     "change": "Requirement 2's install handles an earlier entry whose folder is gone; test added.",
     "requirement": [
      "2"
     ]
    },
    {
     "finding": "19. Record and printed text differ",
     "change": "The question record matches the printed question text."
    },
    {
     "finding": "20. docs/configuration.md not in the docs list",
     "change": "docs/configuration.md added to the documentation list."
    },
    {
     "finding": "21. maister: lint bullet unscoped",
     "change": "The maister: lint bullet is scoped to shipped files."
    },
    {
     "finding": "13. Whitespace in the build path",
     "change": "The build writes its absolute path single-quoted where it runs as a command; a test runs it from a folder with a space under bash, PowerShell and cmd.",
     "requirement": [
      "21"
     ]
    }
   ],
   "artifacts": [
    {
     "path": "implementation/spec-explainer.html",
     "role": "primary",
     "label": "Spec explainer"
    },
    {
     "path": "verification/spec-audit.md",
     "label": "Spec audit"
    }
   ],
   "gate": null
  },
  {
   "id": "specification-approval",
   "name": "Approve specification",
   "icon_hint": "spec",
   "status": "completed",
   "started": null,
   "completed": "2026-12-10T14:50:06Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "continue-to-planning",
     "decision": "Continue to the implementation plan",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "planning",
   "name": "Implementation planning",
   "icon_hint": "plan",
   "status": "completed",
   "started": "2026-12-10T14:50:07Z",
   "completed": "2026-12-10T15:04:59Z",
   "skip_reason": null,
   "summary": "1. OpenCode 2.3.2 spike (8 steps). 2. Engine host foundation and environment (8). 3. Models on OpenCode (8). 4. Delegation and dispatch names (8). 5. The OpenCode question profile and records (9). 6. Hook logic as exported functions (7). 7. OpenCode build core, registry and commands (9). 8. Build prose rewrites, passages and survival checks (8). 9. Plugin entry and its jobs (7). 10. Install script (6). 11. Make, OpenCode lint and CI (6). 12. Documentation (6). 13. Test review and gap analysis (5). About 79 tests in groups 2-12, plus up to 10 in the review. All 23 requirements are served. Complexity is high: the change spans the shared engine, a new build, an in-process plugin and an installer. The ten open audit findings with a clear fix are planned where their fix lands.",
   "headline": "Thirteen task groups, 95 steps, in ten waves: an OpenCode 2.3.2 spike first, then the engine, hooks, build, plugin, install, checks, docs and a test review.",
   "decisions": [
    {
     "decision": "Every group depends on the spike, directly or through another group, so the run stops and asks if plugin registration fails on OpenCode 2.3.2.",
     "by": "run",
     "rationale": "The specification makes the spike the first task group and has the run stop and ask if registration fails."
    },
    {
     "decision": "The engine host sites are split into four groups run in order: foundation, models, delegation and dispatch, questions.",
     "by": "run",
     "rationale": "The code: those groups edit the same files (state.mjs, node-brief.mjs, workflow.mjs), and dispatch names use the model copy ids."
    },
    {
     "decision": "Group 2 adds an opencode test helper so engine tests on the OpenCode host can run before the build exists.",
     "by": "run",
     "rationale": "Housekeeping: tests/helpers.mjs builds a host tree for each variant, and the full OpenCode build arrives only in group 7."
    },
    {
     "decision": "The build is split into a core (group 7), which runs alongside the engine groups, and the prose rewrites (group 8).",
     "by": "run",
     "rationale": "The code: the build core touches no engine file, while the rewrites need the engine's printed wording settled first."
    },
    {
     "decision": "Group 7 creates header-only jobs.mjs and install.mjs so the build can copy every entry file; groups 9 and 10 fill them in.",
     "by": "run",
     "rationale": "The specification: the build stops on a missing entry file."
    },
    {
     "decision": "The plugin's jobs are tested against a built variant.",
     "by": "run",
     "rationale": "The code: jobs.mjs imports the tree's modules by relative path, which exist only in a build."
    },
    {
     "decision": "Each open audit finding is placed where its fix lands: 1 in group 8; 3 in 8 and 9; 4 in 5, 6 and 9; 5 in 7; 6 in 11; 7 in 8; 8 in 10; 9 in 5; 10 in 8 and 11; 11 in 3.",
     "by": "run",
     "rationale": "The audit report names the file and section each fix changes."
    },
    {
     "decision": "Group 13 compares the Copilot build with the base commit 2e432e7.",
     "by": "run",
     "rationale": "Requirement 23: Copilot's built markdown stays byte-identical."
    }
   ],
   "risks": [
    {
     "risk": "You have not yet chosen how the cmd case is handled when the build path holds a space (audit finding 2). The quoting and the cmd test read one table entry, so either option fits, and group 8 stops and asks for the choice if none is recorded by then.",
     "tag": "open",
     "change": "Either keep single quotes, test cmd on a folder without a space and say in the guide that such a folder needs bash, Git Bash or PowerShell; or write the path double-quoted and refuse a build path holding characters cmd treats specially."
    },
    {
     "risk": "If OpenCode 2.3.2 cannot register skills, agents and commands from a plugin, the run stops after the spike and asks you.",
     "tag": "later",
     "change": null,
     "step": "implementation",
     "step_title": "Implementation"
    },
    {
     "risk": "If OpenCode ignores a changed question input before the call, you may be asked the session's retyped question; the hand-over fails open and the answer record still runs.",
     "tag": "later",
     "change": null,
     "step": "verification",
     "step_title": "Verification"
    },
    {
     "risk": "The engine groups and the hook-export group run one after another, so the implementation is long; only the build core and the install script can run alongside them.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "The plan carries about 79 to 89 tests, well above the usual budget, because the change spans the engine, a build, a plugin and an installer.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "A slip in the shared engine edits would change Claude Code or Copilot behaviour.",
     "tag": "later",
     "change": null,
     "step": "verification",
     "step_title": "Verification"
    },
    {
     "risk": "The by-hand checks of every workflow in OpenCode 2.3.2 are not a task group and happen during verification.",
     "tag": "later",
     "change": null,
     "step": "verification",
     "step_title": "Verification"
    }
   ],
   "artifacts": [
    {
     "path": "implementation/implementation-plan.md",
     "role": "primary",
     "html": "implementation/implementation-plan.html"
    }
   ],
   "absent": [
    {
     "artifact": "visual_coverage",
     "path": "implementation/visual-coverage.md",
     "reason": "No design index to cover."
    }
   ],
   "gate": null
  },
  {
   "id": "planning-approval",
   "name": "Approve implementation plan",
   "icon_hint": "plan",
   "status": "completed",
   "started": null,
   "completed": "2026-12-10T15:06:00Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "stop-development",
     "decision": "Stop here",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "planning-approval-publish",
   "name": "Approve implementation plan and publish",
   "icon_hint": "plan",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "implementation",
   "name": "Implementation",
   "icon_hint": "code",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null,
   "delegation": "nested"
  },
  {
   "id": "implementation-approval",
   "name": "Approve implementation",
   "icon_hint": "code",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "tdd-green",
   "name": "Passing test",
   "icon_hint": "verify",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "verification-options",
   "name": "Choosing the checks",
   "icon_hint": "plan",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "verification",
   "name": "Verification",
   "icon_hint": "verify",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null,
   "delegation": "nested"
  },
  {
   "id": "verification-approval",
   "name": "Approve verification",
   "icon_hint": "verify",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "e2e-verification",
   "name": "Browser checks",
   "icon_hint": "verify",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "e2e-approval",
   "name": "Approve browser checks",
   "icon_hint": "verify",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "user-docs",
   "name": "User documentation",
   "icon_hint": "docs",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "docs-approval",
   "name": "Approve documentation",
   "icon_hint": "docs",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "finalization",
   "name": "Finalization",
   "icon_hint": "done",
   "status": "skipped",
   "stopped": true,
   "started": null,
   "completed": null,
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  }
 ],
 "verification": {
  "status": null,
  "suite_run": null,
  "issues": [],
  "fixes": [],
  "reverify_count": 0
 },
 "pages": [
  {
   "kind": "dashboard",
   "name": "Dashboard",
   "href": "dashboard.html",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Specification",
   "href": "implementation/spec.html",
   "phase": "specification",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Implementation plan",
   "href": "implementation/implementation-plan.html",
   "phase": "planning",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Verification report",
   "href": "verification/implementation-verification.html",
   "phase": "verification",
   "written": false,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Browser check report",
   "href": "verification/e2e-verification-report.html",
   "phase": "e2e-verification",
   "written": false,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Visual fidelity",
   "href": "verification/visual-fidelity.html",
   "phase": "e2e-verification",
   "written": false,
   "changing": false
  },
  {
   "kind": "explainer",
   "name": "Specification explainer",
   "href": "implementation/spec-explainer.html",
   "phase": "spec-audit",
   "written": true,
   "changing": false
  }
 ]
};
