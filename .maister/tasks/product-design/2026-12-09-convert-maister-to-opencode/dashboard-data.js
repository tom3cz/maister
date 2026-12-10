window.MAISTER_DATA = {
 "generated": "2026-12-09T15:55:28Z",
 "task": {
  "title": "Convert the Maister plugin to run fully in OpenCode",
  "type": "product-design",
  "status": "completed",
  "description": "Przekonwertuj maister plugin przeznaczony dla claude code na działający w pełni w OpenCode. Upewnij się że wszystki skrypty zostały dostosowane. Chcę równiez dostać jasną instrukcję co zostało zmienione i jak tego używać.",
  "path": ".maister/tasks/product-design/2026-12-09-convert-maister-to-opencode",
  "current_activity": null
 },
 "characteristics": {},
 "phases": [
  {
   "id": "intake",
   "name": "Explore and propose the scope",
   "icon_hint": "analysis",
   "status": "completed",
   "started": "2026-12-09T14:10:20Z",
   "completed": "2026-12-09T14:18:42Z",
   "skip_reason": null,
   "summary": "Problem: Maister runs only in Claude Code and Copilot CLI; you want it fully working in OpenCode V2, every script adapted, with clear instructions. For you, on your own machine. Today one source (22 skills, 29 agents, 5 commands, 103 Node scripts) already feeds a generated Copilot version, the pattern a third host follows; the seams are the manifest, six hooks, three CLAUDE_* environment variables, tool names in prose and the engine's per-host maps. OpenCode V2 has a counterpart for most of it but no session-start hook, no in-app panel and one subagent level by default. Five decisions for the brainstorm: how the version is produced, how it is packaged and installed, each hook's counterpart, delegation with OpenCode's subagents, and how questions, models and commands read. Nothing is drawn: the design is behaviour, rules and wording. Recommended outcome: a brief with a specification, since the task is large and names no screen. Still asked: one question per decision area, then the direction checkpoint and the brief checkpoint.",
   "headline": "Recommended: a brief with a specification for a third, generated OpenCode V2 version of Maister, installed from your checkout, every workflow working, with an English guide.",
   "decisions": [
    {
     "decision": "Target OpenCode V2, not V1",
     "by": "operator",
     "question_id": "scope-target-version",
     "question": "Which OpenCode version is the target?",
     "answer": "OpenCode V2 (said during exploration: \"I mean opencode v2\")",
     "recommended": null,
     "via": "terminal"
    },
    {
     "decision": "Keep Claude Code and Copilot; add OpenCode as a third version generated from the same source",
     "by": "operator",
     "question_id": "scope-hosts",
     "question": "What should happen to the Claude Code and Copilot versions when OpenCode V2 support is added?",
     "answer": "Keep both, add OpenCode as a third",
     "recommended": "Keep both, add OpenCode as a third",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Built and installed from your local checkout only; no CI publishing",
     "by": "operator",
     "question_id": "scope-install",
     "question": "Who installs the OpenCode version, and how?",
     "answer": "Only me, from my local checkout",
     "recommended": "Every user, one install command",
     "as_recommended": false,
     "via": "terminal"
    },
    {
     "decision": "Instructions in English, in the repository docs only",
     "by": "operator",
     "question_id": "scope-guide",
     "question": "What should the instructions on what changed and how to use it be?",
     "answer": "English only, in the repository docs",
     "recommended": "English OpenCode guide plus a Polish summary",
     "as_recommended": false,
     "via": "terminal"
    },
    {
     "decision": "Every workflow works end to end; the browser dashboard replaces Claude Code's in-app run panel",
     "by": "operator",
     "question_id": "scope-coverage",
     "question": "What does \"fully working\" have to cover?",
     "answer": "Every workflow end to end, panel replaced by the dashboard",
     "recommended": "Every workflow end to end, panel replaced by the dashboard",
     "as_recommended": true,
     "via": "terminal"
    }
   ],
   "risks": [
    {
     "risk": "How checkpoints look in OpenCode is unproven: the question tool's exact parameters are not on OpenCode's docs page.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "A workflow step that waits on a subagent, or one that dispatches its own, may behave differently: OpenCode subagents always run in the background and nest one level by default.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "A session could start without Maister's reminders to invoke workflows and ask at checkpoints: OpenCode V2 has no session-start hook.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "No live run panel inside OpenCode; progress is followed in the browser dashboard.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Other users cannot install the OpenCode version until a published channel exists.",
     "tag": "followup",
     "change": null
    }
   ],
   "artifacts": [
    {
     "path": "analysis/scope.md",
     "role": "primary"
    },
    {
     "path": "analysis/explore/product.md",
     "role": "evidence"
    },
    {
     "path": "analysis/explore/copilot-port.md",
     "role": "evidence"
    },
    {
     "path": "analysis/explore/host-seams.md",
     "role": "evidence"
    },
    {
     "path": "analysis/explore/opencode-v2.md",
     "role": "evidence"
    },
    {
     "path": "analysis/explore",
     "label": null,
     "html": null
    }
   ],
   "absent": [
    {
     "artifact": "research_context",
     "path": "context/research-context",
     "reason": "No research task was named."
    },
    {
     "artifact": "work_context",
     "path": "analysis/work-context",
     "reason": "No context pack was named."
    }
   ],
   "gate": null
  },
  {
   "id": "problem",
   "name": "Problem and personas",
   "icon_hint": "analysis",
   "status": "completed",
   "started": "2026-12-09T14:18:42Z",
   "completed": "2026-12-09T14:19:28Z",
   "skip_reason": null,
   "summary": "Maister's skills, agents, checkpoints, hooks and scripts are bound to Claude Code's tool names, lifecycle events and environment variables, so none of it loads in OpenCode V2, which names each differently and lacks a session-start hook, an in-app module and nested subagents by default. Constraints: one source, Claude Code and Copilot unchanged, zero-dependency Node hooks, the gate rule and containment kept, OpenCode V2 only. Eight success criteria: OpenCode lists the commands, skills and agents; every workflow and command runs end to end asking each checkpoint; every host-aware script knows OpenCode; the guard refuses the same commands for subagents; the reminders reach every session and survive compaction; the dashboard works; make build, validate and test cover the new version; and the English guide covers what changed and how to install, use, update and remove it. Who this is for: Maja, a developer who works in OpenCode, and Piotr, the maintainer who keeps three hosts building from one source. Recommended outcome: a brief with a specification.",
   "headline": "Maister cannot run in OpenCode today; the goal is a generated third version where every workflow runs end to end, every script knows OpenCode, and an English guide explains it.",
   "decisions": [],
   "risks": [],
   "artifacts": [
    {
     "path": "analysis/problem-statement.md",
     "role": "primary"
    },
    {
     "path": "analysis/personas.md",
     "role": "review"
    }
   ],
   "gate": null
  },
  {
   "id": "problem-approval",
   "name": "Approve the problem and choose the outcome",
   "icon_hint": "analysis",
   "status": "completed",
   "started": null,
   "completed": "2026-12-09T14:22:05Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "brief-with-spec",
     "decision": "A brief with a feature specification",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "alternatives",
   "name": "Brainstorm alternatives",
   "icon_hint": "plan",
   "status": "completed",
   "started": "2026-12-09T14:22:06Z",
   "completed": "2026-12-09T14:29:26Z",
   "skip_reason": null,
   "summary": "5 decision areas, 0 visual, 15 alternatives (three per area), 6 ideas deferred. Recommendations: Build (a technical choice) — a third build script beside Copilot's, so the Copilot build cannot change; Install — one OpenCode plugin package added once from your checkout's build, updated by rebuilding and restarting; Hooks — one OpenCode plugin does every hook job: reminders set as persistent session instructions and set again after compaction, the guard as a permission evaluate hook for subagents, and the question hand-over and outcome record around the question tool; Delegation — the session dispatches every agent itself and waits for each, as the Copilot version does, so OpenCode's one subagent level suffices; Vocabulary — commands spelled /maister/<name>, checkpoints asked with OpenCode's question tool, every agent on your session's model. No area depends on another.",
   "headline": "Five decision areas for OpenCode V2, each with a recommendation: a third build script, one plugin package, one plugin for every hook job, inline delegation, and /maister/<name> commands on the session's model.",
   "decisions": [
    {
     "decision": "The generated OpenCode build is written outside the tracked files and never committed",
     "by": "run",
     "rationale": "CLAUDE.md's hard rule for generated builds, and your scope answer that it is built from your checkout"
    },
    {
     "decision": "Maister installs into OpenCode's global configuration, never a project's .opencode/ folder",
     "by": "run",
     "rationale": "the install story you confirmed at the scope checkpoint: nothing is written to a project until a workflow runs"
    },
    {
     "decision": "Tool names in prose become OpenCode's: question, subagent, shell, skill, and the explore agent type",
     "by": "run",
     "rationale": "OpenCode V2's tools and agents pages (analysis/explore/opencode-v2.md)"
    },
    {
     "decision": "CLAUDE.md in prose becomes AGENTS.md in the OpenCode build",
     "by": "run",
     "rationale": "OpenCode V2's rules page: AGENTS.md is the primary rules file"
    },
    {
     "decision": "The OpenCode build sets SHIPPED_HOST to opencode, and the engine's host list and per-host maps gain an opencode entry",
     "by": "run",
     "rationale": "the plugin-authoring rule that code learns its host only from SHIPPED_HOST"
    },
    {
     "decision": "The OpenCode build ships no display.mjs",
     "by": "run",
     "rationale": "your scope answer: the browser dashboard replaces the in-app run panel"
    },
    {
     "decision": "Each user-invocable skill gets a generated OpenCode command beside the five source commands",
     "by": "run",
     "rationale": "OpenCode V2's skills page: a skill loads only through the skill tool and is never a slash command"
    },
    {
     "decision": "No source agent gains a tools: list, and every gate-rule copy stays byte-identical",
     "by": "run",
     "rationale": "the plugin-authoring rules and make validate's gate-rule lint"
    }
   ],
   "risks": [
    {
     "risk": "The OpenCode plugin might need OpenCode's own @opencode/plugin package, which would break the rule that hooks have no dependencies.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "The guard could miss a subagent's command if OpenCode's permission hook reports agent names in another form than the guard expects.",
     "tag": "resolved",
     "change": null
    },
    {
     "risk": "You have not yet chosen how the version is built, installed, how each hook's job is done, how delegation works, or how commands, questions and models read.",
     "tag": "resolved",
     "change": null
    }
   ],
   "artifacts": [
    {
     "path": "analysis/alternatives.md",
     "html": "analysis/alternatives.html",
     "role": "primary"
    },
    {
     "path": "analysis/decision-areas.json",
     "role": "evidence"
    }
   ],
   "gate": null
  },
  {
   "id": "sketches",
   "name": "Sketches",
   "icon_hint": "plan",
   "status": "skipped",
   "started": null,
   "completed": "2026-12-09T14:29:26Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "convergence",
   "name": "Converge on a direction",
   "icon_hint": "plan",
   "status": "completed",
   "attempt": 2,
   "started": "2026-12-09T14:42:17Z",
   "completed": "2026-12-09T15:23:54Z",
   "skip_reason": null,
   "summary": "What changed at the second pass, from your note: the vocabulary area. Every skill, agent and command the build writes now carries one maister- prefix — maister-development the skill, /maister-development the command, maister-spec-auditor the agent — since OpenCode gives a plugin's names no namespace and skills such as init, run, research and development would otherwise clash; and the OpenCode version names no model anywhere — every OpenCode entry of the model-tier table hands the choice to the session, the build drops each agent's model line, init writes no Claude model names for OpenCode, and a lint fails a build that names one — so every agent runs on your Qwen session. Checked: model names live only in the tier table in subagents.mjs, the values init copies, and project-analyzer's model: haiku. Unchanged: a third build script into an ignored dist/opencode/, Copilot untouched; one OpenCode plugin package added once from your checkout; that plugin does every hook job (reminders as session instructions set again after compaction, the guard as a permission hook for Maister's subagents, the question hand-over and outcome record); the main session dispatches every agent and waits for each, as on Copilot; checkpoints asked with OpenCode's question tool. No sketches: nothing is on screen.",
   "headline": "Direction revised: one maister- prefix on every skill, agent and command, and no model named anywhere so a Qwen-only setup works; build, install, hooks and delegation as chosen.",
   "decisions": [
    {
     "decision": "Vocabulary: /maister/<name> commands, and the session's model for every agent",
     "by": "operator",
     "question_id": "convergence-decisions-vocabulary",
     "question": "Vocabulary: How do Maister's commands, checkpoints and agent models read in OpenCode?",
     "answer": "/maister/<name> commands, and the session's model for every agent",
     "chosen": [
      "session-model"
     ],
     "recommended": "/maister/<name> commands, and the session's model for every agent",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Build: a third build script beside Copilot's",
     "by": "operator",
     "question_id": "convergence-decisions-build",
     "question": "Build: How is the OpenCode version produced from the one plugin source?",
     "answer": "A third build script beside Copilot's",
     "chosen": [
      "third-script"
     ],
     "recommended": "A third build script beside Copilot's",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Install: one OpenCode plugin package, added once",
     "by": "operator",
     "question_id": "convergence-decisions-install",
     "question": "Install: How do you install, update and remove Maister in OpenCode from your checkout?",
     "answer": "One OpenCode plugin package, added once",
     "chosen": [
      "plugin-package"
     ],
     "recommended": "One OpenCode plugin package, added once",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Hooks: one OpenCode plugin does every hook job",
     "by": "operator",
     "question_id": "convergence-decisions-hooks",
     "question": "Hooks: How does each of Maister's hook jobs work in OpenCode: the reminders, the edition check, the guard, and the question hand-over?",
     "answer": "One OpenCode plugin does every hook job",
     "chosen": [
      "one-plugin"
     ],
     "recommended": "One OpenCode plugin does every hook job",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Delegation: the session dispatches everything itself, as on Copilot",
     "by": "operator",
     "question_id": "convergence-decisions-delegation",
     "question": "Delegation: How do Maister's workflows hand work to OpenCode's subagents, and wait for them?",
     "answer": "The session dispatches everything itself, as on Copilot",
     "chosen": [
      "inline"
     ],
     "recommended": "The session dispatches everything itself, as on Copilot",
     "as_recommended": true,
     "via": "terminal"
    },
    {
     "decision": "Vocabulary: one maister- prefix on every skill, agent and command; every agent on the session's model, no model named anywhere (Qwen-only works)",
     "by": "operator",
     "question_id": "convergence-decisions-vocabulary",
     "question": "Vocabulary, asked again after your note: how are Maister's skills, agents and commands named in OpenCode, with every agent on your session's model and no model named anywhere?",
     "answer": "One maister- prefix everywhere",
     "recommended": "One maister- prefix everywhere",
     "as_recommended": true,
     "via": "terminal"
    }
   ],
   "risks": [
    {
     "risk": "The implementation and verification loops run in the main session, so its context fills faster on long runs than on Claude Code.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Light agents run on your session's model by default, which costs more than a cheaper tier until you set one in .maister/config.yml.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Checkpoints in OpenCode show no option previews; the full write-up is behind More details.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Rewrite rules both builds share are kept in two scripts.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "The plugin package relies on OpenCode registering skills, agents and commands from a plugin, which its docs describe only in outline.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Commands are spelled /maister-<name> in OpenCode, unlike /maister:<name> on Claude Code.",
     "tag": "tradeoff",
     "change": null
    },
    {
     "risk": "Research steps could lose web search with a Qwen-only provider: whether OpenCode's web search tool works there is not on its docs pages.",
     "tag": "resolved",
     "change": null
    }
   ],
   "artifacts": [
    {
     "path": "analysis/design-decisions.md",
     "html": "analysis/design-decisions.html",
     "role": "primary"
    }
   ],
   "gate": null
  },
  {
   "id": "direction-approval",
   "name": "Approve the design direction",
   "icon_hint": "plan",
   "status": "completed",
   "attempt": 2,
   "started": null,
   "completed": "2026-12-09T15:24:15Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "revise-direction",
     "via": "terminal",
     "at": "2026-12-09T14:41:32Z",
     "attempt": 1,
     "reruns": "convergence",
     "note": "2 additional important things, there is a chance that I will use only QWEN llm, I want to ensure that it will work like that without searchong for LLMs which are not available. From my experience, clear name of agents and skills works better in opencode, so check if it's not a good approach to add prefix like maister- to avoid conflicts with potential other agents or skills",
     "decision": "Revise the direction",
     "by": "operator"
    },
    {
     "option": "approve-direction",
     "decision": "Continue to feature specification",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "specification",
   "name": "Feature specification",
   "icon_hint": "spec",
   "status": "completed",
   "attempt": 2,
   "started": "2026-12-09T15:49:40Z",
   "completed": "2026-12-09T15:50:21Z",
   "skip_reason": null,
   "summary": "What changed from your note: step 7, Models. By default every agent runs on your session's model; when you choose to, .maister/config.yml sets OpenCode models in OpenCode's provider/model spelling (with an optional #variant) per tier, per agent (winning over its tier) or per workflow step, providers mixed freely — the session on Qwen with the reviews and the spec audit on a Claude model, or the reverse. A set model OpenCode does not list for your providers is warned about once and that agent runs on the session's model; /maister-init writes the model settings commented out. The guide gains a worked mixed Qwen + Claude example, the checks test the precedence and the fallback, and the build's own no-model lint leaves your project settings alone. Scope boundaries unchanged: behaviour, rules and wording only; file formats, function names and the plugin's internal structure are left to the development workflow's specification. Verified against the installed OpenCode 2.3.2: the question tool's parameters, the permission evaluate hook's fields, and that OpenCode supplies @opencode/plugin to plugins.",
   "headline": "Sixteen steps specify Maister on OpenCode V2; models now: your session's by default, and any provider's per tier, per agent or per step when you set one, so Qwen and Claude can be mixed.",
   "decisions": [
    {
     "decision": "The plugin imports @opencode/plugin and nothing outside Node, so no dependency is installed",
     "by": "run",
     "rationale": "OpenCode 2.3.2's plugin loader supplies the effect and @opencode/plugin modules to every plugin and refuses any other from a plugin's node_modules"
    },
    {
     "decision": "Checkpoints use the engine's question shape without previews: multiSelect becomes multiple, previews dropped, no Other option added",
     "by": "run",
     "rationale": "OpenCode 2.3.2's question tool definition: questions with header, question, options {label, description} and multiple; a free-form answer is added automatically"
    },
    {
     "decision": "The guard decides from the permission hook's agent and action, refusing with its message",
     "by": "run",
     "rationale": "OpenCode 2.3.2's permission evaluate hook carries sessionID, agent, action and resources, and a plugin refuses by setting effect deny with a message"
    }
   ],
   "risks": [
    {
     "risk": "In a non-interactive OpenCode run, where questions are cancelled, a workflow stops at its first checkpoint and says it needs an interactive session — a behaviour this specification chose without asking.",
     "tag": "open",
     "change": "let a non-interactive run take each checkpoint's recommended answer and record it as a default"
    },
    {
     "risk": "When web search is unavailable, a research step goes on with the project and fetched pages and marks its findings as gathered without web search — a behaviour this specification chose without asking.",
     "tag": "open",
     "change": "stop the research step and ask you instead when web search is unavailable"
    },
    {
     "risk": "A model you set that OpenCode does not list for your providers is warned about once and that agent runs on the session's model — a fallback this specification chose without asking.",
     "tag": "open",
     "change": "stop the run and ask you which model to use instead"
    },
    {
     "risk": "The exact spelling of the one install step from a local build is not confirmed: OpenCode's plugin add names npm and Git specifiers, and its configuration takes a local folder.",
     "tag": "followup",
     "change": null
    },
    {
     "risk": "If OpenCode cannot register one kind of file (skills, agents or commands) from a plugin, the install would have to place that kind another way.",
     "tag": "followup",
     "change": null
    }
   ],
   "artifacts": [
    {
     "path": "analysis/feature-spec.md",
     "html": "analysis/feature-spec.html",
     "role": "primary"
    }
   ],
   "gate": null
  },
  {
   "id": "screens",
   "name": "Final screens",
   "icon_hint": "spec",
   "status": "skipped",
   "attempt": 2,
   "started": null,
   "completed": "2026-12-09T15:50:21Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "brief",
   "name": "Product brief and delivery scope",
   "icon_hint": "docs",
   "status": "completed",
   "attempt": 2,
   "started": "2026-12-09T15:50:22Z",
   "completed": "2026-12-09T15:54:00Z",
   "skip_reason": null,
   "summary": "What changed from your note: the models rule, carried through the brief, the delivery scope and the explainer — the session's model by default, and any provider's model per tier, per agent or per step when you set one, so Qwen and Claude can be mixed; an unavailable set model falls back to the session's with one warning. Core: the problem, who it is for, the constraints, nine success criteria (the ninth now the models rule) and the six user stories whole. Persona cards: Maja and Piotr. Design decisions: the five chosen areas and three deferred ideas, pointing at the decision record, whose models line the specification's step 7 now supersedes. What changes: the sixteen-step feature specification carried in full. No screens were drawn — the design settles behaviour, rules and wording — so the brief revise rewrites the brief, and the screens-and-brief revise rewrites the specification first. The delivery scope lists one member, this repository, with the whole of the work in one statement, written from what the design agreed, and states every agreed exclusion: CI publishing, an in-app panel, OpenCode V1, a Polish guide, nested subagents, and any change to Claude Code or Copilot. The check: the scope carries all 18 agreed points — the 13 decisions, the models note, the six stories folded into the work, and the exclusions — and none is missing. The product explainer was rewritten and its check passed with no findings (11 figures, 7 sections, 27 evidence links).",
   "headline": "Designed: Maister as a third, generated OpenCode V2 host — one-step install, maister- names, your session's model by default with any provider's model settable to mix Qwen and Claude, one plugin for every hook job.",
   "decisions": [],
   "risks": [],
   "artifacts": [
    {
     "path": "outputs/product-explainer.html",
     "role": "primary",
     "label": "Product explainer"
    },
    {
     "path": "outputs/product-brief.md",
     "html": "outputs/product-brief.html",
     "role": "review"
    },
    {
     "path": "outputs/delivery-scope.yml",
     "role": "review"
    }
   ],
   "gate": null
  },
  {
   "id": "brief-approval",
   "name": "Approve the brief and the screens",
   "icon_hint": "docs",
   "status": "completed",
   "attempt": 2,
   "started": null,
   "completed": "2026-12-09T15:55:22Z",
   "skip_reason": null,
   "summary": null,
   "decisions": [
    {
     "option": "change-screens-and-brief",
     "via": "terminal",
     "at": "2026-12-09T15:49:35Z",
     "attempt": 1,
     "reruns": "specification",
     "note": "Session's model by default, but keep the possibility to define models, since I may want to mix Qwen with Claude models: spell out a model per agent as well as per tier, any provider in OpenCode's provider/model form, and a mixed Qwen + Claude example in the guide.",
     "decision": "Change the screens and brief",
     "by": "operator"
    },
    {
     "option": "approve-brief",
     "decision": "Approve the brief",
     "by": "operator",
     "via": "terminal"
    }
   ],
   "risks": [],
   "artifacts": [],
   "gate": null
  },
  {
   "id": "completion",
   "name": "Completion",
   "icon_hint": "done",
   "status": "completed",
   "started": "2026-12-09T15:55:23Z",
   "completed": "2026-12-09T15:55:28Z",
   "skip_reason": null,
   "summary": "The approved brief, its sixteen-step feature specification and the delivery scope are handed to the development workflow, which copies them from this task directory; one repository is in scope.",
   "headline": "The design brief for Maister on OpenCode V2 is approved and ready for the development workflow.",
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
   "name": "Alternatives",
   "href": "analysis/alternatives.html",
   "phase": "alternatives",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Design decisions",
   "href": "analysis/design-decisions.html",
   "phase": "convergence",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Feature specification",
   "href": "analysis/feature-spec.html",
   "phase": "specification",
   "written": true,
   "changing": false
  },
  {
   "kind": "document",
   "name": "Product brief",
   "href": "outputs/product-brief.html",
   "phase": "brief",
   "written": true,
   "changing": false
  },
  {
   "kind": "explainer",
   "name": "Explainer",
   "href": "outputs/product-explainer.html",
   "phase": "brief",
   "written": true,
   "changing": false
  }
 ]
};
