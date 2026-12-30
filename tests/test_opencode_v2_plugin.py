"""Plugin-handler check for convert_maister_to_opencode_v2.py.

Converts the repository's plugin, then drives the generated OpenCode plugin
(`plugins/maister-compatibility/index.ts`) through tests/opencode_v2_plugin_harness.mjs:
which sessions are the plugin's own (Maister 2.x beside 3.x), the session rules and their split,
the test-command ceiling, the question denial, the dashboard reminder, the destructive guard and
the idle continuation (R11), the last on the harness's fake clock. Skipped when Node.js is missing.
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
# Where the harness puts the plugin, below its work folder: the place it has in a configuration folder.
HARNESS_PLUGIN = Path("config", "plugins", "maister-compatibility", "plugin.mjs")

FINDING3_LINE = ("moved to the background at its foreground wait (the 30-minute ceiling for a recognised "
                 "test command, OpenCode's default otherwise)")
CEILING_MS = 30 * 60 * 1000
TASK = ".maister/tasks/development/2026-12-15-slugify"
REMINDER_HEADER = "MAISTER DASHBOARD REMINDER"
RULES_HEADER = "MAISTER ON OPENCODE\n"
POINTER_HEADER = "MAISTER 2.x NAMES\n"
# Only a 3.x state has a top-level `workflow:` block.
ENGINE_STATE = 'workflow:\n  source: development.yml\ntask:\n  title: "Slugify"\n  status: in_progress\n'
ENGINE_COMMAND = "node '/home/me/.config/opencode/plugins/maister3/skills/workflow-engine/scripts/workflow.mjs' next"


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


def inbox(text: str, inbox_id: str, kind: str = "user", session: str = MAIN, skills: tuple[str, ...] = ()) -> dict:
    payload = {"text": text}
    if skills:
        payload["skills"] = [{"id": s, "name": s, "text": skill_content(s)} for s in skills]
    return event("session.inbox.enqueued", sessionID=session, inboxID=inbox_id,
                 item={"type": kind, "payload": payload, "delivery": "steer"})


def skill_content(skill: str) -> str:
    return f'<skill_content name="{skill}">\n# Skill: {skill}\n</skill_content>'


def message(message_id: str, *texts: str, role: str = "user") -> dict:
    """One of a request's messages; an attached skill is a text part of its own, before the person's text."""
    return {"id": message_id, "role": role, "content": [{"type": "text", "text": text} for text in texts]}


def command_text(version: str, command: str) -> str:
    return f"<!-- Maister {version} command: {command} -->\n\n**ACTION REQUIRED**: delegate to a subagent."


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


def load(skill: str = "maister-development", session: str = MAIN) -> dict:
    """The session loads a skill; a Maister one is a sign of its version."""
    return tool(session, "skill", id=skill)


def context(session: str = MAIN, agent: str = "build", messages: tuple[dict, ...] = ()) -> dict:
    return {"op": "context", "sessionID": session, "agent": agent, "messages": list(messages)}


def permission(session: str, agent: str, action: str, *resources: str) -> dict:
    return {"op": "permission", "sessionID": session, "agent": agent, "action": action,
            "resources": list(resources) or ["*"]}


def reminders(texts: list[str]) -> list[str]:
    return [t for t in texts if t.startswith(REMINDER_HEADER)]


def given(texts: list[str]) -> str:
    """What a request got: "rules" (a main session's full ones), "pointer" (alone), "nothing", or the texts
    themselves."""
    if not texts:
        return "nothing"
    if len(texts) >= 2 and texts[0].startswith(RULES_HEADER):
        return "rules"
    return "pointer" if len(texts) == 1 and texts[0].startswith(POINTER_HEADER) else repr(texts)


def advance(seconds: int) -> dict:
    return {"op": "advance", "seconds": seconds}


def child_running(child: str, parent: str = MAIN, agent: str = "general") -> list[dict]:
    return [created(child, parent=parent, agent=agent), started(child)]


def work(session: str = MAIN) -> dict:
    """New work: the session writes a file outside .maister/."""
    return tool(session, "write", path="src/slugify.js")


# A main session at work on Maister 2.x in its first turn, with no state yet; the work comes after the
# person's message.
START = [created(MAIN), inbox("Run the Maister workflow", "msg_person_1"), started(), load(), work()]
# The same in a mid-phase run.
BEGIN = [*START, state("in_progress", 1)]
# The person answers a question of the main session.
ANSWER = [form_created("frm_a"), event("form.replied", id="frm_a", sessionID=MAIN, answer={"q0": "Continue"})]


class PluginNamesTest(unittest.TestCase):
    """What the generated plugin names must exist; reads the plugin's text, so it needs no Node."""

    def test_named_ids_are_emitted_and_exempt_agents_are_the_source_hooks(self):
        conv = load_converter()
        source = REPO / "plugins" / "maister"
        emitted = {f"maister-{p.stem}" for p in (source / "agents").glob("*.md")}
        emitted |= {f"maister-{p.parent.name}" for p in (source / "skills").glob("*/SKILL.md")}
        # The first line names the plugin's own folder, not a skill, agent or command.
        named = set(conv.MAISTER_ID_RE.findall(conv.PLUGIN_TS.split("\n", 1)[1]))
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
            [sys.executable, "-I", str(CONVERTER), str(REPO / "plugins" / "maister"), "--target", str(cls.bundle)],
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
        check = subprocess.run([NODE, "--check", str(out["work"] / HARNESS_PLUGIN)], capture_output=True, text=True)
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
                           conv.AUTO_CONTINUE_MARKER, "// maister-compatibility: side by side with Maister 3.x, v1"):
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
            load(session="main"), load(session="early-main"),
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "context", "sessionID": "child", "agent": "probe-asker"},
            {"op": "context", "sessionID": "top-maister", "agent": "maister-implementation-planner"},
            # Seen before the plugin loaded: no session.created, so the agent id decides.
            {"op": "context", "sessionID": "early-runner", "agent": "maister-test-suite-runner"},
            load(session="early-general"),
            {"op": "context", "sessionID": "early-general", "agent": "general"},
            {"op": "context", "sessionID": "early-main", "agent": "build"},
        ])
        main, child, top, runner, _, general, early_main = out["results"][5:]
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

    def test_the_claude_agent_provider_gets_the_texts_in_its_own_copy_too(self):
        # OpenCode's Claude Agent provider copies the system text into this option before any plugin adds to it.
        ours = {"claudeCodeAgent": "", "claudeCodeInstructions": "The project says so."}
        for start, op in (([], "context"), ([load()], "context"), ([load()], "compaction")):
            for options in (ours, {"effort": "high"}):
                with self.subTest(op=op, signs=len(start), options=sorted(options)):
                    out = self.harness([created(MAIN), *start,
                                        {"op": op, "sessionID": MAIN, "agent": "build", "options": options}])
                    result = out["results"][-1]
                    self.assertTrue(result["given"])
                    texts = "\n\n".join(["The project says so.", *result["given"]])
                    self.assertEqual(result["options"], {**ours, "claudeCodeInstructions": texts} if options is ours else options)

    # 3 -----------------------------------------------------------------------------------------
    def test_session_rules_wording_and_compaction_anchors(self):
        out = self.harness([
            created("main"), load(session="main"),
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "compaction", "sessionID": "main"},
            {"op": "event", "type": "session.compaction.ended", "data": {"sessionID": "main", "reason": "auto"}},
            {"op": "context", "sessionID": "main", "agent": "build"},
            {"op": "context", "sessionID": "main", "agent": "build"},
        ])
        (shared, main), compaction, _, after, later = out["results"][2:]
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
        with self.subTest("the turn rule names the person's stop as a proper end"):
            self.assertIn("chose to stop, pause or continue later", main)
            self.assertIn("how to resume with the task folder", main)
            self.assertIn("do not ask again", main)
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

    # Which version a session uses (Maister 2.x beside 3.x) -----------------------------------------
    def test_a_session_with_no_sign_gets_only_the_pointer_and_each_2x_sign_brings_the_full_rules(self):
        plain = [created(MAIN), created("ses_child", parent=MAIN, agent="general"),
                 context(), context("ses_child", "general"), {"op": "compaction", "sessionID": MAIN},
                 event("session.compaction.ended", sessionID=MAIN, reason="auto"), context()]
        _, _, main, child, compaction, _, after = self.harness(plain)["results"]
        self.assertEqual([given(main), given(child), given(after)], ["pointer"] * 3)
        self.assertEqual(compaction, [])
        self.assertIn("/maister-<name>", main[0])
        self.assertNotIn("maister3", main[0], "the pointer is limited to its own names")

        signs = {
            "the skill tool": [load("maister-quick-dev")],
            "a subagent": [tool(MAIN, "subagent", agent="maister-gap-analyzer", description="Gaps", prompt="Find gaps")],
            "an attached skill, as announced": [inbox("Add slugify", "msg_1", skills=("maister-development",))],
            "session.skill.activated": [event("session.skill.activated", sessionID=MAIN, id="maister-development",
                                              name="maister-development", text="# Development")],
            "a state file written": [state("in_progress", 1)],
        }
        for label, acts in signs.items():
            with self.subTest(sign=label):
                out = self.harness([created(MAIN), context(), *acts, context()],
                                   project=self.project(f"sign-{type(self).runs}"))
                self.assertEqual([given(out["results"][1]), given(out["results"][-1])], ["pointer", "rules"])
        with self.subTest(sign="the session's own agent"):
            out = self.harness([created("top", agent="maister-gap-analyzer"), context("top", "maister-gap-analyzer")])
            self.assertEqual(given(out["results"][-1]), "rules")

        quoted = skill_content("maister-development")
        others = {
            "another skill": [load("brainstorming")],
            "another agent": [tool(MAIN, "subagent", agent="explore", description="Look", prompt="Use maister-development")],
            "the state file read": [state_file("in_progress", 1), tool(MAIN, "read", path=STATE)],
            "a skill quoted in the person's text": [context(messages=[message("msg_1", f"What is this?\n{quoted}")])],
            "a subagent's result": [context(messages=[message("msg_1", f'<background-result kind="subagent">\n{quoted}')])],
            "the model's own text": [context(messages=[message("msg_1", quoted, role="assistant")])],
        }
        for label, acts in others.items():
            with self.subTest(no_sign=label):
                out = self.harness([created(MAIN), *acts, context()], project=self.project(f"no-sign-{type(self).runs}"))
                self.assertEqual(given(out["results"][-1]), "pointer")

    def test_an_attached_skill_and_a_command_bring_the_rules_in_the_first_request(self):
        cases = {"an attached skill": (skill_content("maister-mockup-studio"), "Draw the login screen"),
                 "a command": (command_text("2.x", "maister-reviews-code") + "\n\nsrc/",)}
        for label, texts in cases.items():
            messages = [message("msg_1", *texts)]
            with self.subTest(case=label):
                out = self.harness([created(MAIN), context(messages=messages)])
                self.assertEqual(given(out["results"][-1]), "rules")
            with self.subTest(case=label, first="a compaction, right after a restart"):
                out = self.harness([{"op": "compaction", "sessionID": MAIN, "messages": messages}])
                self.assertEqual(len(out["results"][0]), 1)

    def test_the_newest_sign_wins_and_an_old_message_does_not_outrank_a_later_call(self):
        engine = tool(MAIN, "shell", command=ENGINE_COMMAND)
        old2 = message("msg_1", skill_content("maister-development"), "Go")
        old3 = message("msg_1", command_text("3.x", "maister3-development"))
        new2, plain = message("msg_2", command_text("2.x", "maister-reviews-code")), message("msg_2", "Go on")
        cases = {
            "2.x, then a 3.x skill": ([load(), load("maister3-development")], [], "nothing"),
            "2.x, then a 3.x agent": ([load(), tool(MAIN, "subagent", agent="maister3-gap-analyzer")], [], "nothing"),
            "2.x, then a 3.x engine command": ([load(), engine], [], "nothing"),
            "2.x, then a 3.x skill attached": ([load(), inbox("Go", "msg_9", skills=("maister3-development",))], [], "nothing"),
            "2.x, then a 3.x command": ([load()], [old3], "nothing"),
            "3.x, then a 2.x skill": ([load("maister3-development"), load()], [], "rules"),
            "3.x, then a 2.x state written": ([engine, state("in_progress", 1)], [], "rules"),
            "two messages, the later one 2.x": ([], [old3, new2], "rules"),
            "an old 2.x message, a later 3.x call": ([context(messages=[old2]), engine], [old2, plain], "nothing"),
            "an old 3.x message, a later 2.x call": ([context(messages=[old3]), load()], [old3, plain], "rules"),
            "a 3.x call, then a new 2.x message": ([context(messages=[old3]), engine], [old3, new2], "rules"),
            # Sent while the model was busy: its place is after the call the model had decided on.
            "a 2.x message sent during a turn, read after a 3.x call": (
                [started(), context(messages=[old3]), inbox("Go", "msg_2", skills=("maister-development",)), engine],
                [old3, message("msg_2", skill_content("maister-development"), "Go")], "rules"),
            # The event may arrive after the request that already carried the message.
            "a late announcement of a message already read": (
                [context(messages=[old2]), load("maister3-development"),
                 inbox("Go", "msg_1", skills=("maister-development",))], [old2], "nothing"),
            "a shell command that only names the 3.x folder": (
                [load(), tool(MAIN, "shell", command="ls plugins/maister3/lib")], [], "rules"),
        }
        for label, (acts, messages, expected) in cases.items():
            with self.subTest(case=label):
                out = self.harness([created(MAIN), *acts, context(messages=messages)],
                                   project=self.project(f"newest-{type(self).runs}"))
                self.assertEqual(given(out["results"][-1]), expected)

        child, late = created("ses_child", parent=MAIN, agent="general"), load(session="ses_child")
        with self.subTest("a message sent during a turn counts from the request that reads it"):
            question = permission("ses_child", "general", "question")
            out = self.harness([created(MAIN), child, load(), started(), inbox("Go", "msg_1", skills=("maister3-development",)),
                                question, context(messages=[message("msg_1", skill_content("maister3-development"), "Go")]),
                                question])["results"]
            self.assertEqual([out[5]["effect"], out[7]["effect"]], ["deny", "allow"])
        with self.subTest("a subagent session follows its main session"):
            out = self.harness([created(MAIN), child, load("maister3-development"), late, context(),
                                context("ses_child", "general"), load(), context("ses_child", "general")])["results"]
            self.assertEqual([given(out[4]), given(out[5])], ["nothing"] * 2, "an old agent does not switch it back")
            self.assertTrue(len(out[7]) == 1 and out[7][0].startswith(RULES_HEADER), out[7])
        with self.subTest("a subagent's call is a sign while its main session has none"):
            out = self.harness([created(MAIN), child, late, context()])["results"]
            self.assertEqual(given(out[-1]), "rules")

    def test_in_a_3x_session_the_plugin_does_nothing_of_its_own(self):
        touch = lambda name: {"op": "touch", "path": f"{TASK}/{name}", "offsetSeconds": -10}
        engine = tool(MAIN, "shell", command=ENGINE_COMMAND)
        checks = [context(), context("ses_child", "general"), context(),
                  event("session.compaction.ended", sessionID=MAIN, reason="auto"), context(),
                  {"op": "compaction", "sessionID": MAIN},
                  permission("ses_child", "general", "shell", "git clean -n"),
                  permission("ses_child", "explore", "shell", "git clean -n"),
                  permission("ses_child", "general", "question"),
                  succeeded(), advance(120), PROMPTS]
        # The session wrote a 2.x run that is mid-phase, its dashboard old: only the version keeps the plugin silent.
        setup = [*BEGIN, touch("dashboard.html"), touch("dashboard-data.js"),
                 created("ses_child", parent=MAIN, agent="general")]

        def outcome(*acts):
            r = self.harness([*setup, *acts, succeeded("ses_child"), *checks],
                             project=self.project(f"version-{type(self).runs}"))["results"][-len(checks):]
            return {"requests": [given(r[i]) for i in (0, 2, 4)], "subagent": (r[1] or ["nothing"])[0].split("\n")[0],
                    "reminders": len(reminders(r[2])), "compaction": len(r[5]),
                    "effects": [r[i]["effect"] for i in (6, 7, 8)], "pushes": len(r[11])}

        self.assertEqual(outcome(engine), {"requests": ["nothing"] * 3, "subagent": "nothing", "reminders": 0,
                                           "compaction": 0, "effects": ["allow"] * 3, "pushes": 0})
        with self.subTest("the same steps in a 2.x session"):
            self.assertEqual(outcome(), {"requests": ["rules"] * 3, "subagent": RULES_HEADER.strip(), "reminders": 1,
                                         "compaction": 1, "effects": ["deny"] * 3, "pushes": 1})
        with self.subTest("the session turns to 3.x while the wait after the last hold runs"):
            counts, _ = self.continuation([*BEGIN, *child_running("ses_child"), succeeded(), succeeded("ses_child"),
                                           advance(30), engine, advance(120), PROMPTS])
            self.assertEqual(counts, [0])

    def test_maister_agents_are_guarded_in_every_session(self):
        for label, acts in {"no sign": [], "2.x": [load()], "3.x": [load("maister3-development")]}.items():
            with self.subTest(session=label):
                out = self.harness([created(MAIN), created("ses_child", parent=MAIN, agent="maister-implementation-planner"),
                                    *acts, permission("ses_child", "maister-implementation-planner", "shell", "git clean -n"),
                                    permission("ses_child", "general", "shell", "git clean -n")])["results"]
                self.assertEqual(out[-2]["effect"], "deny")
                self.assertEqual(out[-1]["effect"], "allow" if label == "3.x" else "deny")

    def test_a_state_with_a_workflow_block_is_never_pushed_on_and_is_no_sign(self):
        write = tool(MAIN, "write", {"op": "touch", "path": STATE, "offsetSeconds": 5, "content": ENGINE_STATE}, path=STATE)
        with self.subTest("no sign"):
            out = self.harness([created(MAIN), write, context()], project=self.project("engine-state-sign"))
            self.assertEqual(given(out["results"][-1]), "pointer")
        touch = lambda name: {"op": "touch", "path": f"{TASK}/{name}", "offsetSeconds": -10}
        for label, before in {"written by a 2.x session": START, "in place of the 2.x state it wrote": BEGIN}.items():
            with self.subTest(case=label):
                counts, out = self.continuation([*before, touch("dashboard.html"), touch("dashboard-data.js"), write,
                                                 context(), context(), succeeded(), PROMPTS, advance(120), PROMPTS])
                self.assertEqual(counts, [0, 0])
                self.assertEqual(reminders(out["results"][-5]), [])

    def test_the_longer_wait_is_not_given_to_a_command_of_a_3x_session(self):
        shell = {"op": "shell", "command": "npm test", "timeout": 120000}
        call = lambda session, *during: tool(session, "shell", *during, command="npm test")
        three, two = [created("ses_3"), load("maister3-development", "ses_3")], [created("ses_2"), load(session="ses_2")]

        def timeouts(steps, results):
            """What each shell got, in the order they were created, those created during a call included."""
            for step, result in zip(steps, results):
                if step["op"] == "shell":
                    yield result["timeout"]
                elif step["op"] == "tool":
                    yield from timeouts(step["during"], result)

        cases = {
            "a 3.x session": ([*three, call("ses_3", shell)], [120000]),
            "a subagent of a 3.x session": ([*three, created("ses_child", parent="ses_3", agent="general"),
                                             call("ses_child", shell)], [120000]),
            "a 2.x session": ([*two, call("ses_2", shell)], [CEILING_MS]),
            "a session with no sign": ([created(MAIN), call(MAIN, shell)], [CEILING_MS]),
            "no call seen": ([*three, shell], [CEILING_MS]),
            "a call pairs once": ([*three, call("ses_3", shell), shell], [120000, CEILING_MS]),
            "two sessions announced it": ([*three, *two, call("ses_3", call("ses_2", shell, shell))], [CEILING_MS] * 2),
            "two sessions announced it, the 3.x one last": ([*three, *two, call("ses_2", call("ses_3", shell, shell))],
                                                            [CEILING_MS] * 2),
        }
        for label, (steps, expected) in cases.items():
            with self.subTest(case=label):
                self.assertEqual(list(timeouts(steps, self.harness(steps)["results"])), expected)

    def test_a_2x_session_is_told_the_configuration_folder_and_what_the_placeholder_stands_for(self):
        out = self.harness([created(MAIN), created("ses_child", parent=MAIN, agent="general"), load(),
                            context(), context("ses_child", "general")])
        config = str((out["work"] / "config").resolve())
        for who, texts in zip(("main session", "subagent"), out["results"][-2:]):
            with self.subTest(who=who):
                self.assertIn(f"the OpenCode configuration folder is {config}.", texts[0])
                self.assertIn("__MAISTER_OPENCODE_CONFIG_DIR__ stands for that folder", texts[0])
        # An installer replaces the placeholder wherever it stands whole, so the plugin's file never holds it.
        self.assertNotIn("__MAISTER_OPENCODE_CONFIG_DIR__", self.plugin.read_text(encoding="utf-8"))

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
                            created("main"), load(session="main"), context, context], project=stale)
        with self.subTest("never for a state written before the session"):
            self.assertEqual(reminders(out["results"][5]) + reminders(out["results"][6]), [])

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

    # The person decides (the repeated question) -----------------------------------------------------
    def test_a_stop_answered_at_a_checkpoint_is_never_overridden(self):
        """The plan checkpoint is answered with a stop; the model records it, says goodbye and ends its turn."""
        rounds = []
        for i in range(1, 5):
            rounds += [form_created(f"frm_{i}"),
                       event("form.replied", id=f"frm_{i}", sessionID=MAIN, answer={"q0": "Stop here, I continue in another session"}),
                       state("in_progress", 10 * i),  # the model writes the answer down
                       succeeded(), PROMPTS, advance(120), PROMPTS, started()]
        counts, _ = self.continuation([*BEGIN, *rounds])
        self.assertEqual(counts, [0] * 8, "the plugin pushed the run on after the person chose to stop")

    def test_a_stop_typed_in_the_chat_is_never_overridden(self):
        steps = [*BEGIN, inbox("Stop for today, I will go on tomorrow", "msg_person_2"),
                 succeeded(), PROMPTS, advance(120), PROMPTS]
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [0, 0], "the plugin pushed the run on after the person asked to stop")

    def test_a_run_that_breaks_off_in_a_long_test_after_the_answer_is_still_rescued(self):
        cypress = "npx cypress run"
        steps = [*BEGIN, form_created("frm_1"),
                 event("form.replied", id="frm_1", sessionID=MAIN, answer={"q0": "Continue"}),
                 tool(MAIN, "shell", shell_created("sh_1", MAIN, cypress), shell_exited("sh_1"), command=cypress),
                 succeeded(), advance(120), PROMPTS]
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [1])

    def test_closing_the_question_or_interrupting_the_turn_is_followed_by_no_push(self):
        closed = event("form.cancelled", id="frm_1", sessionID=MAIN)
        # What 2.5.1 sends when the person closes the form, and when they interrupt; a subagent's result may
        # wake the session afterwards.
        cases = {"the question closed": [form_created("frm_1"), closed],
                 "the question closed, which ends the turn": [form_created("frm_1"), closed, interrupted("user"), started()],
                 "the turn interrupted": [interrupted("user"), started()]}
        for label, acts in cases.items():
            with self.subTest(case=label):
                counts, _ = self.continuation([*BEGIN, *acts, succeeded(), PROMPTS, advance(120), PROMPTS])
                self.assertEqual(counts, [0, 0])

    def test_after_an_answer_what_is_not_new_work_leaves_the_plugin_silent(self):
        cases = {
            "read": [tool(MAIN, "read", path="src/slugify.js")],
            "todo update": [tool(MAIN, "todowrite", todos=[])],
            "another shell command": [tool(MAIN, "shell", command="git status")],
            "a write under .maister/": [tool(MAIN, "write", path=f"{TASK}/implementation/work-log.md"), state("in_progress", 5)],
            "an edit under a .maister/ named from elsewhere": [tool(MAIN, "edit", path="../other/.maister/docs/INDEX.md")],
            "a patch under .maister/": [tool(MAIN, "patch", patchText=f"*** Begin Patch\n*** Update File: {STATE}\n*** End Patch")],
            "a patch whose paths cannot be read": [tool(MAIN, "patch", patchText="src/slugify.js")],
            "Code Mode": [tool(MAIN, "execute", code="await tools.write({ path: 'src/slugify.js' })")],
            "a subagent's work": [*child_running("ses_child"), work("ses_child"),
                                  tool("ses_child", "shell", command="npx cypress run"), succeeded("ses_child")],
        }
        for label, acts in cases.items():
            with self.subTest(case=label):
                counts, _ = self.continuation([*BEGIN, *ANSWER, *acts, succeeded(), PROMPTS, advance(120), PROMPTS])
                self.assertEqual(counts, [0, 0])

    def test_after_an_answer_new_work_lets_the_plugin_push_again(self):
        cases = {
            "a subagent": tool(MAIN, "subagent", agent="explore", description="Look", prompt="Look around"),
            "a skill": tool(MAIN, "skill", id="maister-development"),
            "a test command": tool(MAIN, "shell", command="cd web && npm test"),
            "a file written": tool(MAIN, "write", path="src/slugify.js"),
            "a file edited by its absolute path": tool(MAIN, "edit", path="/project/src/slugify.js"),
            "a folder that only starts like .maister": tool(MAIN, "write", path=".maister-notes/plan.md"),
            "a patch, one of its files outside .maister/": tool(
                MAIN, "patch", patchText=f"*** Begin Patch\n*** Update File: {STATE}\n*** Add File: src/a.js\n*** End Patch"),
        }
        for label, call in cases.items():
            with self.subTest(case=label):
                counts, _ = self.continuation([*BEGIN, *ANSWER, succeeded(), PROMPTS, started(), call, succeeded(), PROMPTS])
                self.assertEqual(counts, [0, 1])

    def test_a_person_acting_while_the_grace_period_runs_stops_the_push_that_was_due(self):
        cases = {"an answer": ANSWER,
                 "a closed question": [form_created("frm_1"), event("form.cancelled", id="frm_1", sessionID=MAIN)],
                 "a chat message": [inbox("Leave it for today", "msg_person_2")]}
        for label, acts in cases.items():
            with self.subTest(case=label):
                counts, _ = self.continuation([*BEGIN, *child_running("ses_child"), succeeded(), succeeded("ses_child"),
                                               advance(30), PROMPTS, *acts, advance(120), PROMPTS])
                self.assertEqual(counts, [0, 0])

    def test_after_three_pushes_only_the_person_or_new_work_other_than_a_skill_starts_the_count_again(self):
        turn = lambda *acts: [started(), *acts, succeeded(), PROMPTS]
        skill = tool(MAIN, "skill", id="maister-development")
        subagent = tool(MAIN, "subagent", agent="explore", description="Look", prompt="Look around")
        steps = [*BEGIN, succeeded(), PROMPTS, *turn(), *turn(), *turn(),       # 1, 2, 3, 3
                 *turn(skill), *turn(state("in_progress", 5)),                  # 3, 3: neither is progress
                 *turn(*child_running("ses_child"), succeeded("ses_child")),    # 3: a session created is no call of the main's
                 *turn(subagent), *turn(), *turn(), *turn(),                    # 4, 5, 6, 6
                 inbox("Go on", "msg_person_2"), *turn(skill)]                  # 7: the person restarted it, the skill is work
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [1, 2, 3, 3, 3, 3, 3, 4, 5, 6, 6, 7])

    def test_a_call_decided_before_the_model_read_the_persons_message_is_not_new_work(self):
        """The person types while the model is busy; the call it had already decided on goes out after the message."""
        steps = [*BEGIN, inbox("Stop for today", "msg_person_2"), work(),
                 context(), succeeded(), PROMPTS, advance(120), PROMPTS,                      # 0, 0
                 inbox("Go on", "msg_person_3"), started(), context(), work(), succeeded(), PROMPTS]  # 1
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 1])

    # 7 -----------------------------------------------------------------------------------------
    def test_continuation_capped_at_three_and_reset_by_person_not_by_state_rewrite(self):
        own = lambda inbox_id, text: [inbox(text, inbox_id), started(), succeeded(), PROMPTS]
        steps = [*BEGIN, succeeded(), PROMPTS,                                          # 1
                 *own("msg_harness_1", f"{MARKER} carry on"),                           # 2: marker and id
                 *own("msg_harness_2", "carry on"),                                     # 3: the remembered id only
                 *own("msg_race", f"{MARKER} carry on"),                                # 3: the marker only (the race)
                 advance(120), PROMPTS,                                                 # 3: capped
                 inbox("Go on, please", "msg_person_2"), started(), work(), succeeded(), PROMPTS,  # 4: the person resets
                 *own("msg_harness_4", f"{MARKER} carry on"),                           # 5
                 *own("msg_harness_5", f"{MARKER} carry on"),                           # 6: the count is 3 again
                 state("in_progress", 5), *own("msg_harness_6", f"{MARKER} carry on")]  # 6: a state rewrite does not
        counts, out = self.continuation(steps, echo=False)
        self.assertEqual(counts, [1, 2, 3, 3, 3, 4, 5, 6, 6])
        for prompt in out["results"][-1]:
            with self.subTest(prompt=prompt["text"][:40]):
                self.assertEqual(prompt["sessionID"], MAIN)
                self.assertTrue(prompt["text"].startswith(MARKER), prompt["text"])
                self.assertIn(STATE, prompt["text"])
                self.assertIn("next step of the current phase", prompt["text"])
                self.assertIn("chose to stop", prompt["text"])
                self.assertIn("ask nothing", prompt["text"])
                self.assertIn("still needs the person's answer", prompt["text"])
                self.assertNotIn("question tool", prompt["text"])
        sends = [line for line in out["logs"] if "auto-continue" in line and MAIN in line]
        self.assertTrue(any("1/3" in line for line in sends) and any("3/3" in line for line in sends), out["logs"])

    # 8 -----------------------------------------------------------------------------------------
    def test_continuation_never_with_an_open_form_or_after_an_abnormal_turn_end(self):
        steps = [*BEGIN, form_created("frm_1"), succeeded(), PROMPTS, advance(120), PROMPTS,          # 0, 0
                 started(), event("form.cancelled", id="frm_1", sessionID=MAIN), succeeded(), PROMPTS,  # closed: 0
                 started(), work(), succeeded(), PROMPTS,                                            # new work: 1
                 started(), work(), form_created("frm_2"), succeeded(), PROMPTS,                     # open: 1
                 started(), event("form.replied", id="frm_2", sessionID=MAIN, answer={"q0": "Yes"}),
                 succeeded(), PROMPTS,                                                               # answered: 1
                 started(), work(), succeeded(), PROMPTS,                                            # new work: 2
                 interrupted("user"), PROMPTS, advance(120), PROMPTS,                                # aborted: 2
                 started(), interrupted("superseded"), PROMPTS,                                      # dismissed: 2
                 started(), work(), failed(), PROMPTS,                                               # failed: 2
                 started(), work(), *child_running("ses_child"), interrupted("user"),
                 succeeded("ses_child"), advance(120), PROMPTS,                                      # no grace: 2
                 started(), work(), succeeded(), PROMPTS]                                            # normal: 3
        counts, _ = self.continuation(steps)
        self.assertEqual(counts, [0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3])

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
            counts, _ = self.continuation([state_file("in_progress", -3600), *START, succeeded(), PROMPTS])
            self.assertEqual(counts, [0])
        with self.subTest("no state at all"):
            counts, _ = self.continuation([*START, succeeded(), PROMPTS])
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
                 created(side), inbox("What does utils.js do?", "msg_side_1", session=side), started(side), load(session=side), work(side),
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
                 created(new), inbox(f"Resume {TASK}", "msg_new_1", session=new), started(new), load(session=new), work(new),
                 tool(new, "read", path=STATE), succeeded(new), PROMPTS,                            # 0: only read
                 started(new), tool(new, "edit", state_file("in_progress", 2), path=STATE),
                 succeeded(new), PROMPTS,                                                           # 1: it wrote
                 started(), work(), succeeded(), PROMPTS]                                           # 1: not the old one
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
                counts, _ = self.continuation([*START, call, succeeded(), PROMPTS])
                self.assertEqual(counts, [1])
        with self.subTest("a subagent's write belongs to its main session"):
            counts, out = self.continuation([*START, *child_running("ses_child"),
                                             state("in_progress", 2, by="ses_child"),
                                             succeeded("ses_child"), succeeded(), PROMPTS])
            self.assertEqual(counts, [1])
            self.assertEqual(out["results"][-1][0]["sessionID"], MAIN)
        with self.subTest("a command naming nothing while another session runs is not taken as the writer"):
            counts, _ = self.continuation([*START, created("ses_side"), started("ses_side"),
                                           tool(MAIN, "shell", write, command="python3 save.py"),
                                           succeeded(), PROMPTS])
            self.assertEqual(counts, [0])
        with self.subTest("a failed write claims nothing"):
            failed_write = {**tool(MAIN, "edit", path=STATE), "status": "error"}
            counts, _ = self.continuation([state_file("in_progress", 1), *START, failed_write,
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
