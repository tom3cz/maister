"""Plugin-handler check for convert_maister_to_opencode_v2.py.

Converts the repository's plugin, then drives the generated OpenCode plugin
(`plugins/maister-compatibility/index.ts`) through tests/opencode_v2_plugin_harness.mjs:
the session rules and their split, the test-command ceiling, the question denial, the
dashboard reminder, the destructive guard and the idle continuation (R11), the last on the
harness's fake clock. Skipped when Node.js is missing.
Run from the repository root:

    python3 -m unittest tests.test_opencode_v2_plugin
"""
from __future__ import annotations

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"
HARNESS = REPO / "tests" / "opencode_v2_plugin_harness.mjs"
NODE = shutil.which("node")

FINDING3_LINE = ("moved to the background at its foreground wait (the 30-minute ceiling for a recognised "
                 "test command, OpenCode's default otherwise)")
CEILING_MS = 30 * 60 * 1000
TASK = ".maister/tasks/development/2026-12-15-slugify"
REMINDER_HEADER = "MAISTER DASHBOARD REMINDER"


def load_converter():
    spec = importlib.util.spec_from_file_location("converter_v2_plugin", CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def created(session: str, parent: str | None = None, agent: str | None = None) -> dict:
    data = {"sessionID": session}
    if parent:
        data["parentID"] = parent
    if agent:
        data["agent"] = agent
    return {"op": "event", "type": "session.created", "data": data}


# The continuation (R11) scenarios, on the event shapes probe P2 recorded.
MAIN = "ses_main"
MARKER = "[maister auto-continue]"
STATE = f"{TASK}/orchestrator-state.yml"
PROMPTS = {"op": "prompts"}


def event(kind: str, **data) -> dict:
    return {"op": "event", "type": kind, "data": data}


def started(session: str = MAIN) -> dict:
    return event("session.execution.started", sessionID=session)


def succeeded(session: str = MAIN) -> dict:
    return event("session.execution.succeeded", sessionID=session)


def interrupted(reason: str, session: str = MAIN) -> dict:
    return event("session.execution.interrupted", sessionID=session, reason=reason)


def failed(session: str = MAIN) -> dict:
    return event("session.execution.failed", sessionID=session, error={"type": "unknown", "message": "aborted"})


def inbox(text: str, inbox_id: str, kind: str = "user", session: str = MAIN) -> dict:
    return event("session.inbox.enqueued", sessionID=session, inboxID=inbox_id,
                 item={"type": kind, "payload": {"text": text}, "delivery": "steer"})


def shell_created(shell_id: str, session: str, command: str, background: bool | None = None) -> dict:
    metadata = {"sessionID": session, "callID": f"call-{shell_id}"}
    if background is not None:  # absent, not false, for a foreground call
        metadata["background"] = background
    return event("shell.created", info={"id": shell_id, "status": "running", "command": command, "cwd": "/project",
                                        "shell": "/bin/bash", "file": f"/data/{shell_id}.out", "pid": 4242,
                                        "metadata": metadata, "time": {"started": 0}})


def shell_exited(shell_id: str) -> dict:
    return event("shell.exited", id=shell_id, exit=0, status="exited")


def form_created(form_id: str, session: str = MAIN) -> dict:
    return event("form.created", form={"id": form_id, "sessionID": session, "title": "Questions",
                                       "metadata": {"kind": "question"}, "fields": [{"key": "q0", "title": "Proceed"}]})


def state_file(status: str, offset: int, path: str = STATE) -> dict:
    """The state file changes on disk; on its own, no session is seen to write it."""
    return {"op": "touch", "path": path, "offsetSeconds": offset,
            "content": f'task:\n  title: "Slugify"\n  status: {status}\n  current_phase: implementation\n'}


def tool(session: str, name: str, *during: dict, **tool_input) -> dict:
    return {"op": "tool", "sessionID": session, "tool": name, "input": tool_input, "during": list(during)}


def state(status: str, offset: int, by: str = MAIN, path: str = STATE) -> dict:
    """A session writes the state file with its write tool."""
    return tool(by, "write", state_file(status, offset, path), path=path)


def context(session: str = MAIN, agent: str = "build") -> dict:
    return {"op": "context", "sessionID": session, "agent": agent}


def reminders(texts: list[str]) -> list[str]:
    return [t for t in texts if t.startswith(REMINDER_HEADER)]


def advance(seconds: int) -> dict:
    return {"op": "advance", "seconds": seconds}


def child_running(child: str, parent: str = MAIN, agent: str = "general") -> list[dict]:
    return [created(child, parent=parent, agent=agent), started(child)]


# A main session in a mid-phase run, executing its first turn.
BEGIN = [created(MAIN), inbox("Run the Maister workflow", "msg_person_1"), started(), state("in_progress", 1)]


class PluginNamesTest(unittest.TestCase):
    """What the generated plugin names must exist; reads the plugin's text, so it needs no Node."""

    def test_named_ids_are_emitted_and_exempt_agents_are_the_source_hooks(self):
        conv = load_converter()
        source = REPO / "plugins" / "maister"
        emitted = {f"maister-{p.stem}" for p in (source / "agents").glob("*.md")}
        emitted |= {f"maister-{p.parent.name}" for p in (source / "skills").glob("*/SKILL.md")}
        named = set(conv.MAISTER_ID_RE.findall(conv.PLUGIN_TS))
        self.assertIn("maister-orchestrator-framework", named)
        self.assertEqual(named - emitted, set(), "the plugin names an ID the bundle does not hold")

        block = re.search(r"DESTRUCTIVE_GUARD_EXEMPT_AGENTS = new Set\(\[(.*?)\]\)", conv.PLUGIN_TS, re.S)
        hook = (source / "hooks" / "block-destructive-commands.sh").read_text(encoding="utf-8")
        case = re.search(r'case "\$AGENT_TYPE" in\s*\n\s*([a-z0-9|-]+)\)', hook)
        self.assertEqual(set(re.findall(r'"([^"]+)"', block.group(1))),
                         {f"maister-{name}" for name in case.group(1).split("|")})


@unittest.skipUnless(NODE, "Node.js is not installed; the plugin harness needs it")
class PluginHandlerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-plugin-")
        cls.root = Path(cls._tmp.name)
        cls.bundle = cls.root / "bundle"
        cls.conversion = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )
        cls.plugin = cls.bundle / "plugins" / "maister-compatibility" / "index.ts"
        cls.runs = 0

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def setUp(self):
        self.assertEqual(self.conversion.returncode, 0, self.conversion.stdout + self.conversion.stderr)

    def harness(self, steps, project: Path | None = None, fail_hooks=(), echo: bool = True) -> dict:
        type(self).runs += 1
        work = self.root / f"harness-{self.runs}"
        work.mkdir()
        scenario = {"steps": steps, "failHooks": list(fail_hooks), "echoPrompts": echo}
        if project is not None:
            scenario["project"] = str(project)
        run = subprocess.run([NODE, "--no-warnings", str(HARNESS), str(self.plugin), str(work)],
                             input=json.dumps(scenario), capture_output=True, text=True, timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr)
        out = json.loads(run.stdout)
        out["work"] = work
        return out

    def project(self, name: str) -> Path:
        folder = self.root / name
        folder.mkdir()
        return folder

    # 1 -----------------------------------------------------------------------------------------
    def test_plugin_parses_and_validator_requires_its_markers(self):
        out = self.harness([])
        self.assertEqual(out["setup"], "ok", out.get("setupError"))
        check = subprocess.run([NODE, "--check", str(out["work"] / "plugin.mjs")], capture_output=True, text=True)
        self.assertEqual(check.returncode, 0, check.stderr)
        self.assertEqual(out["hooks"][0], "permission.evaluate", "the guard must be hooked first")

        conv = load_converter()
        counts = (len(list((self.bundle / "agents").glob("*.md"))),
                  len(list((self.bundle / "skills").glob("*/SKILL.md"))),
                  len(list((self.bundle / "commands").rglob("*.md"))))
        self.assertEqual(conv.validate(self.bundle, *counts), [])
        original = self.plugin.read_text(encoding="utf-8")
        try:
            for marker in ('ctx.shell.hook("create.before"', 'event.action === "question"', "ctx.event.subscribe()",
                           conv.AUTO_CONTINUE_MARKER):
                with self.subTest(marker=marker):
                    self.assertIn(marker, original)
                    self.plugin.write_text(original.replace(marker, "/* removed */"), encoding="utf-8")
                    errors = conv.validate(self.bundle, *counts)
                    self.assertTrue(any(marker in e for e in errors), f"validate() accepted a plugin without {marker}")
        finally:
            self.plugin.write_text(original, encoding="utf-8")

    # 2 -----------------------------------------------------------------------------------------
    def test_session_split_by_parent_id_then_agent_id(self):
        out = self.harness([
            created("main"),
            created("child", parent="main", agent="probe-asker"),
            created("top-maister", agent="maister-implementation-planner"),
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "context", "sessionID": "child", "agent": "probe-asker"},
            {"op": "context", "sessionID": "top-maister", "agent": "maister-implementation-planner"},
            # Seen before the plugin loaded: no session.created, so the agent id decides.
            {"op": "context", "sessionID": "early-runner", "agent": "maister-test-suite-runner"},
            {"op": "context", "sessionID": "early-general", "agent": "general"},
            {"op": "context", "sessionID": "early-main", "agent": "build"},
        ])
        main, child, top, runner, general, early_main = out["results"][3:]
        shared = child
        self.assertEqual(len(shared), 1, "a subagent gets the shared rules only")
        self.assertEqual(main[0], shared[0], "a main session gets the shared rules too")
        self.assertEqual(len(main), 2, "a main session gets the shared and the main rules")
        self.assertIn("never end your turn in the middle of a phase", main[1].lower())
        cases = {"created without parentID, maister agent": (top, 2),
                 "pre-load exempt agent (audit finding 5)": (runner, 1),
                 "pre-load general": (general, 1),
                 "pre-load primary agent": (early_main, 2)}
        for label, (texts, count) in cases.items():
            with self.subTest(case=label):
                self.assertEqual(len(texts), count, texts)

    # 3 -----------------------------------------------------------------------------------------
    def test_session_rules_wording_and_compaction_anchors(self):
        out = self.harness([
            created("main"),
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "compaction", "sessionID": "main"},
            {"op": "event", "type": "session.compaction.ended", "data": {"sessionID": "main", "reason": "auto"}},
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "context", "sessionID": "main", "agent": "build"},
        ])
        (shared, main), compaction, _, after, later = out["results"][1:]
        everything = "\n".join(dict.fromkeys([shared, main, *compaction, *after]))  # each distinct text once
        with self.subTest("finding 3 line"):
            self.assertEqual(shared.count(FINDING3_LINE), 1, shared)
            self.assertEqual(everything.count("30-minute ceiling"), 1, "30-minute ceiling outside the finding-3 clause")
        with self.subTest("no log-and-poll rule"):
            self.assertIsNone(re.search(r"log file|tail\s+-f|sleep\s+\d|poll (?:it|the log) every|redirect",
                                        everything, re.IGNORECASE))
        with self.subTest("shared rules R6, R8, R13"):
            self.assertIn("<background-result", shared)
            self.assertIn("not your final result", shared)
            self.assertIn("only for a process meant to keep running", shared)
            self.assertIn("returns its question in its result", shared)
        with self.subTest("main rules R7 and the dashboard"):
            self.assertIn("rewrite dashboard-data.js before the next step", main)
        with self.subTest("R9 anchors in the compaction text and once after compaction.ended"):
            anchors = [t for t in after if t.startswith("MAISTER AFTER COMPACTION")]
            self.assertEqual(len(anchors), 1, after)
            for anchor in ("maister-* skill", "§ 2", "§ 8", "orchestrator-state.yml", "dashboard-data.js", "wave"):
                self.assertIn(anchor, anchors[0])
            self.assertIn(anchors[0], "\n".join(compaction))
            self.assertFalse([t for t in later if t.startswith("MAISTER AFTER COMPACTION")], "anchors pushed twice")
        with self.subTest("AGENTS.md has no chat fallback for questions"):
            agents_md = (self.bundle / "AGENTS.md").read_text(encoding="utf-8")
            self.assertNotIn("in chat and WAIT", agents_md)
            self.assertIn("question", agents_md)

    # 4 -----------------------------------------------------------------------------------------
    def test_test_command_ceiling(self):
        raised = ["npx cypress run --spec e2e", "npm test", "cd web && npm run e2e", "yarn test:unit",
                  "pnpm e2e:ci", "python -m pytest -q", "pytest tests", "npx playwright test", "npx jest",
                  "npx vitest run", "go test ./...", "cargo test", "dotnet test", "./gradlew test", "mvn test",
                  "make check", "bundle exec rspec", "vendor/bin/phpunit", "npx mocha"]
        skipped = ["npx cypress open", "npx vitest --watch", "npx jest --watchAll", "npx playwright test --ui",
                   "npm run test:watch", "npm install", "git status", "make build", "ls -la"]
        steps = [{"op": "shell", "command": c, "timeout": 120000} for c in raised + skipped]
        steps += [{"op": "shell", "command": "npm test", "timeout": 3600000},
                  {"op": "shell", "command": "npm test", "timeout": 0}]
        results = [r["timeout"] for r in self.harness(steps)["results"]]
        for command, timeout in zip(raised, results):
            with self.subTest(raised=command):
                self.assertEqual(timeout, CEILING_MS)
        for command, timeout in zip(skipped, results[len(raised):]):
            with self.subTest(skipped=command):
                self.assertEqual(timeout, 120000)
        with self.subTest("never lowered"):
            self.assertEqual(results[-2], 3600000)
        with self.subTest("0 left unchanged"):
            self.assertEqual(results[-1], 0)

    # 5 -----------------------------------------------------------------------------------------
    def test_question_denial_and_dashboard_reminder(self):
        question = lambda session, agent: {"op": "permission", "sessionID": session, "agent": agent,
                                           "action": "question", "resources": ["*"]}
        out = self.harness([
            created("main"),
            created("child", parent="main", agent="probe-asker"),
            question("child", "probe-asker"),
            question("main", "build"),
            question("early-runner", "maister-test-suite-runner"),
        ])
        child, main, runner = out["results"][2:]
        self.assertEqual(child["effect"], "deny")
        self.assertIn("return your question in your result", child["message"].lower())
        self.assertEqual(main["effect"], "allow")
        self.assertEqual(runner["effect"], "deny", "the guard's exempt list must not apply to the question denial")

        context = {"op": "context", "sessionID": "main", "agent": "build"}
        write_state = lambda offset, status="in_progress": state(status, offset, by="main",
                                                                  path=f"{TASK}/orchestrator-state.yml")
        sub_context = {"op": "context", "sessionID": "child", "agent": "probe-asker"}
        touch = lambda name, offset: {"op": "touch", "path": f"{TASK}/{name}", "offsetSeconds": offset}

        project = self.project("dashboard-project")
        out = self.harness([
            created("main"), created("child", parent="main", agent="maister-implementation-planner"),
            touch("dashboard.html", 5), touch("dashboard-data.js", 10), write_state(20),
            context, context, sub_context,                                  # 5, 6, 7
            touch("dashboard-data.js", 30), context,                        # 9
            write_state(40), context, context,                              # 11, 12
            write_state(50, "completed"), context, context,                 # 14, 15
        ], project=project)
        r = out["results"]
        with self.subTest("not on the first stale request"):
            self.assertEqual(reminders(r[5]), [])
        with self.subTest("on the next request, naming both files"):
            self.assertEqual(len(reminders(r[6])), 1, r[6])
            self.assertIn(f"{TASK}/dashboard-data.js", reminders(r[6])[0])
            self.assertIn(f"{TASK}/orchestrator-state.yml", reminders(r[6])[0])
        with self.subTest("never to a subagent"):
            self.assertEqual(reminders(r[7]), [])
        with self.subTest("not once the dashboard is rewritten"):
            self.assertEqual(reminders(r[9]), [])
        with self.subTest("a new state write restarts the wait"):
            self.assertEqual(reminders(r[11]), [])
            self.assertEqual(len(reminders(r[12])), 1)
        with self.subTest("never once the task is completed, however stale the dashboard"):
            self.assertEqual(reminders(r[14]) + reminders(r[15]), [])

        bare = self.project("no-dashboard-html")
        out = self.harness([created("main"), touch("dashboard-data.js", 10), write_state(20),
                            context, context], project=bare)
        with self.subTest("never without dashboard.html"):
            self.assertEqual(reminders(out["results"][3]) + reminders(out["results"][4]), [])

        stale = self.project("state-before-session")
        out = self.harness([touch("dashboard.html", -7200), touch("dashboard-data.js", -7200),
                            state_file("in_progress", -3600, f"{TASK}/orchestrator-state.yml"),
                            created("main"), context, context], project=stale)
        with self.subTest("never for a state written before the session"):
            self.assertEqual(reminders(out["results"][4]) + reminders(out["results"][5]), [])

    # 6 -----------------------------------------------------------------------------------------
    def test_guard_denies_destructive_shell_from_guarded_agents(self):
        shell = lambda agent, resources: {"op": "permission", "sessionID": f"ses-{agent}", "agent": agent,
                                          "action": "shell", "resources": resources}
        out = self.harness([
            created("ses-general", parent="main", agent="general"),
            shell("general", ["git clean -n"]),
            shell("general", ["cd project", "git clean -n"]),
            shell("maister-test-suite-runner", ["git clean -n"]),
            shell("general", ["git status"]),
            shell("build", ["git clean -n"]),
        ])
        denied, compound, exempt, harmless, primary = out["results"][1:]
        self.assertEqual(denied["effect"], "deny")
        self.assertIn("destructive", denied["message"])
        self.assertEqual(compound["effect"], "deny", "each part of a split command must be checked")
        self.assertEqual(exempt["effect"], "allow")
        self.assertEqual(harmless["effect"], "allow")
        self.assertEqual(primary["effect"], "allow", "the primary agent follows OpenCode permissions")

        with self.subTest("every other hook fails open with one log line"):
            others = ["session.context", "session.compaction", "shell.create.before", "tool.execute.before",
                      "tool.execute.after", "event.subscribe"]
            out = self.harness([shell("general", ["git clean -n"])], fail_hooks=others)
            self.assertEqual(out["setup"], "ok", out.get("setupError"))
            self.assertEqual(out["results"][0]["effect"], "deny")
            self.assertEqual(len(out["logs"]), len(others), out["logs"])
        with self.subTest("the guard's set-up failure fails the setup"):
            out = self.harness([], fail_hooks=["permission.evaluate"])
            self.assertEqual(out["setup"], "failed")

    # Continuation (R11) ---------------------------------------------------------------------------
    def continuation(self, steps, echo: bool = True) -> tuple[list[int], dict]:
        """Runs the steps in a fresh project; returns the prompt count at each PROMPTS step, and the output."""
        out = self.harness(steps, project=self.project(f"continuation-{type(self).runs + 1}"), echo=echo)
        counts = [len(r) for step, r in zip(steps, out["results"]) if step is PROMPTS]
        return counts, out

    # 7 -----------------------------------------------------------------------------------------
    def test_continuation_capped_at_three_and_reset_by_person_or_state_rewrite(self):
        own = lambda inbox_id, text: [inbox(text, inbox_id), started(), succeeded(), PROMPTS]
        steps = [*BEGIN, succeeded(), PROMPTS,                                          # 1
                 *own("msg_harness_1", f"{MARKER} carry on"),                           # 2: marker and id
                 *own("msg_harness_2", "carry on"),                                     # 3: the remembered id only
                 *own("msg_race", f"{MARKER} carry on"),                                # 3: the marker only (the race)
                 advance(120), PROMPTS,                                                 # 3: capped
                 inbox("Go on, please", "msg_person_2"), started(), succeeded(), PROMPTS,   # 4: the person resets
                 *own("msg_harness_4", f"{MARKER} carry on"),                           # 5
                 *own("msg_harness_5", f"{MARKER} carry on"),                           # 6: the count is 3 again
                 state("in_progress", 5), *own("msg_harness_6", f"{MARKER} carry on")]  # 7: a state rewrite resets
        counts, out = self.continuation(steps, echo=False)
        self.assertEqual(counts, [1, 2, 3, 3, 3, 4, 5, 6, 7])
        for prompt in out["results"][-1]:
            with self.subTest(prompt=prompt["text"][:40]):
                self.assertEqual(prompt["sessionID"], MAIN)
                self.assertTrue(prompt["text"].startswith(MARKER), prompt["text"])
                self.assertIn(STATE, prompt["text"])
                self.assertIn("next step of the current phase", prompt["text"])
                self.assertIn("question tool", prompt["text"])
        sends = [line for line in out["logs"] if "auto-continue" in line and MAIN in line]
        self.assertTrue(any("1/3" in line for line in sends) and any("3/3" in line for line in sends), out["logs"])

    # 8 -----------------------------------------------------------------------------------------
    def test_continuation_never_with_an_open_form_or_after_an_abnormal_turn_end(self):
        steps = [*BEGIN, form_created("frm_1"), succeeded(), PROMPTS, advance(120), PROMPTS,          # 0, 0
                 started(), event("form.cancelled", id="frm_1", sessionID=MAIN), succeeded(), PROMPTS,  # 1
                 form_created("frm_2"), succeeded(), PROMPTS,                                        # 1
                 started(), event("form.replied", id="frm_2", sessionID=MAIN, answer={"q0": "Yes"}),
                 succeeded(), PROMPTS,                                                               # 2
                 interrupted("user"), PROMPTS, advance(120), PROMPTS,                                # aborted: 2
                 started(), interrupted("superseded"), PROMPTS,                                      # dismissed: 2
                 started(), failed(), PROMPTS,                                                       # failed: 2
                 started(), *child_running("ses_child"), interrupted("user"),
                 succeeded("ses_child"), advance(120), PROMPTS,                                      # no grace: 2
                 started(), succeeded(), PROMPTS]                                                    # normal: 3
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 1, 1, 2, 2, 2, 2, 2, 2, 3])

    # 9 -----------------------------------------------------------------------------------------
    def test_continuation_held_by_a_running_descendant_and_its_waited_on_command(self):
        steps = [*BEGIN, *child_running("ses_child", agent="maister-implementation-runner"),
                 *child_running("ses_grand", parent="ses_child", agent="maister-task-group-implementer"),
                 succeeded(), PROMPTS,                                                 # the child runs: 0
                 succeeded("ses_child"), advance(300), PROMPTS,                        # the grandchild runs: 0
                 shell_created("sh_g", "ses_grand", "sleep 200; echo built"),          # foreground, no exit
                 succeeded("ses_grand"), advance(300), PROMPTS,                        # moved to the background: 0
                 shell_exited("sh_g"), PROMPTS, advance(61), PROMPTS]                  # last hold ended: 0, then 1
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 0, 0, 1])
        self.assertEqual({p["sessionID"] for p in out["results"][-1]}, {MAIN}, "never prompt a subagent session")

    # 10 ----------------------------------------------------------------------------------------
    def test_continuation_ignores_a_background_server_but_not_a_background_test_command(self):
        steps = [*BEGIN, shell_created("sh_srv", MAIN, "npm run dev -- --port 5173", background=True),
                 succeeded(), PROMPTS,                                                 # a server never holds: 1
                 shell_created("sh_fg", MAIN, "sleep 140; echo done"), succeeded(),    # the main's own, moved
                 advance(300), PROMPTS, shell_exited("sh_fg"), advance(61), PROMPTS]   # 1, then 2
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [1, 1, 2])

        steps = [*BEGIN, *child_running("ses_child"),
                 shell_created("sh_t", "ses_child", "npx cypress run --spec e2e", background=True),
                 succeeded("ses_child"), succeeded(), PROMPTS, advance(300), PROMPTS,  # a test command holds: 0
                 event("shell.deleted", id="sh_t"), advance(61), PROMPTS]              # shell.deleted ends it: 1
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 1])

    # 11 ----------------------------------------------------------------------------------------
    def test_continuation_needs_a_mid_phase_state_written_in_this_session(self):
        with self.subTest("state written before the session"):
            counts, _ = self.continuation([state_file("in_progress", -3600), *BEGIN[:3], succeeded(), PROMPTS])
            self.assertEqual(counts, [0])
        with self.subTest("no state at all"):
            counts, _ = self.continuation([*BEGIN[:3], succeeded(), PROMPTS])
            self.assertEqual(counts, [0])
        with self.subTest("finished, failed or blocked; then pending and quoted in_progress"):
            steps = [*BEGIN]
            for offset, status in enumerate(["completed", "failed", "blocked"], start=2):
                steps += [state(status, offset), succeeded(), PROMPTS, started()]
            steps += [state("pending", 5), succeeded(), PROMPTS, state('"in_progress"', 6), succeeded(), PROMPTS]
            counts, _ = self.continuation(steps)
            self.assertEqual(counts, [0, 0, 0, 1, 2])

    def test_continuation_follows_the_newest_state_the_session_wrote(self):
        other = ".maister/tasks/research/2026-12-16-other/orchestrator-state.yml"
        other_state = lambda status, offset: state(status, offset, path=other)
        steps = [*BEGIN, other_state("completed", 2), succeeded(), PROMPTS,       # the newest one is finished: 0
                 started(), other_state("in_progress", 3), succeeded(), PROMPTS]  # it is mid-phase: 1
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 1])
        text = out["results"][-1][0]["text"]
        self.assertIn(other, text)
        self.assertNotIn(STATE, text)

    # Which session a workflow belongs to ------------------------------------------------------------
    def test_two_sessions_only_the_one_that_works_on_the_workflow_is_continued_and_reminded(self):
        side, dashboard = "ses_side", f"{TASK}/dashboard-data.js"
        touch = lambda path, offset: {"op": "touch", "path": path, "offsetSeconds": offset}
        steps = [*BEGIN, touch(f"{TASK}/dashboard.html", -10), touch(dashboard, -10),
                 created(side), inbox("What does utils.js do?", "msg_side_1", session=side), started(side),
                 tool(side, "read", path=STATE),
                 tool(side, "shell", command=f"cat {STATE}"),
                 # The workflow's session writes while the side session's command, naming the task, runs.
                 tool(side, "shell", state_file("in_progress", 2), command=f"ls {TASK}"),
                 tool(side, "shell", state_file("in_progress", 3), command="ls"),
                 context(side), context(side), succeeded(side), PROMPTS, advance(120), PROMPTS,     # 0, 0
                 context(), context(), succeeded(), PROMPTS]                                        # 1
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 1])
        self.assertEqual(out["results"][-1][0]["sessionID"], MAIN)
        texts = [r for step, r in zip(steps, out["results"]) if step["op"] == "context"]
        self.assertEqual([len(reminders(t)) for t in texts], [0, 0, 0, 1], "only the workflow's session is reminded")

    def test_a_resumed_task_passes_to_the_session_that_writes_it(self):
        new = "ses_resumed"
        steps = [*BEGIN, interrupted("user"),
                 created(new), inbox(f"Resume {TASK}", "msg_new_1", session=new), started(new),
                 tool(new, "read", path=STATE), succeeded(new), PROMPTS,                            # 0: only read
                 started(new), tool(new, "edit", state_file("in_progress", 2), path=STATE),
                 succeeded(new), PROMPTS,                                                           # 1: it wrote
                 started(), succeeded(), PROMPTS]                                                   # 1: not the old one
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 1, 1])
        self.assertEqual(out["results"][-1][0]["sessionID"], new)

    def test_the_state_may_be_written_by_any_tool_and_by_a_subagent(self):
        write = state_file("in_progress", 2)
        folder = Path(TASK).name
        cases = {
            "shell naming the file": tool(MAIN, "shell", write, command=f"sed -i s/pending/in_progress/ {STATE}"),
            "shell naming the task folder": tool(MAIN, "shell", write,
                                                 command=f"cd .maister/tasks/*/{folder} && python3 - <<'PY'\nPY"),
            "shell naming nothing, no other session running": tool(MAIN, "shell", write, command="python3 save.py"),
            "patch": tool(MAIN, "patch", write, patchText=f"*** Update File: {STATE}"),
        }
        for label, call in cases.items():
            with self.subTest(case=label):
                counts, _ = self.continuation([*BEGIN[:3], call, succeeded(), PROMPTS])
                self.assertEqual(counts, [1])
        with self.subTest("a subagent's write belongs to its main session"):
            counts, out = self.continuation([*BEGIN[:3], *child_running("ses_child"),
                                             state("in_progress", 2, by="ses_child"),
                                             succeeded("ses_child"), succeeded(), PROMPTS])
            self.assertEqual(counts, [1])
            self.assertEqual(out["results"][-1][0]["sessionID"], MAIN)
        with self.subTest("a command naming nothing while another session runs is not taken as the writer"):
            counts, _ = self.continuation([*BEGIN[:3], created("ses_side"), started("ses_side"),
                                           tool(MAIN, "shell", write, command="python3 save.py"),
                                           succeeded(), PROMPTS])
            self.assertEqual(counts, [0])
        with self.subTest("a failed write claims nothing"):
            failed_write = {**tool(MAIN, "edit", path=STATE), "status": "error"}
            counts, _ = self.continuation([state_file("in_progress", 1), *BEGIN[:3], failed_write,
                                           succeeded(), PROMPTS])
            self.assertEqual(counts, [0])

    # 12 ----------------------------------------------------------------------------------------
    def test_grace_period_sends_sixty_seconds_after_the_last_hold_and_counts(self):
        steps = list(BEGIN)
        for n in range(1, 5):
            steps += [*child_running(f"ses_child_{n}"), succeeded(), PROMPTS,
                      succeeded(f"ses_child_{n}"), PROMPTS, advance(59), PROMPTS, advance(1), PROMPTS]
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 0, 1,  1, 1, 1, 2,  2, 2, 2, 3,  3, 3, 3, 3])
        self.assertTrue(any("auto-continue 3/3" in line for line in out["logs"]), out["logs"])

    # 13 ----------------------------------------------------------------------------------------
    def test_grace_period_no_send_when_the_main_session_runs_again(self):
        background_result = '<background-result kind="subagent" sessionID="ses_child" state="completed">done'
        steps = [*BEGIN, *child_running("ses_child"), succeeded(), PROMPTS,
                 succeeded("ses_child"), advance(30), PROMPTS,                          # the timer runs: 0
                 inbox(background_result, "msg_bg_1", kind="synthetic"), started(),     # a new execution
                 advance(120), PROMPTS,                                                 # cancelled: 0
                 succeeded(), PROMPTS, advance(120), PROMPTS]                           # a normal turn end: 1, 1
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 0, 1, 1])
        fired = [r for step, r in zip(steps, out["results"]) if step.get("op") == "advance"]
        self.assertEqual(fired[1], 0, "the main session's new execution must cancel the timer")

    # 14 ----------------------------------------------------------------------------------------
    def test_grace_period_restarts_when_a_descendant_runs_again(self):
        steps = [*BEGIN, *child_running("ses_child"), succeeded(), PROMPTS,
                 succeeded("ses_child"), advance(30), PROMPTS,                          # t=30 of the first timer
                 started("ses_child"), advance(60), PROMPTS,                            # the hold came back: 0
                 succeeded("ses_child"), advance(59), PROMPTS, advance(1), PROMPTS]     # a new 60 s: 0, then 1
        counts, out = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 0, 0, 1])
        fired = [r for step, r in zip(steps, out["results"]) if step.get("op") == "advance"]
        self.assertEqual(fired, [0, 0, 0, 1], "the returning hold must cancel the timer, the next end start it again")


if __name__ == "__main__":
    unittest.main()
