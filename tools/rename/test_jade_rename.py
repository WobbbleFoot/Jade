"""Tests for jade_rename.py (JADE-RENAME-a). Standard library only.

Run from the repo root:  python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py'
(-B keeps __pycache__ out of tools/rename: --apply refuses a dirty worktree and .gitignore does not
list it.)

The fixtures in here spell the old name on purpose; tools/rename/ is a skip path of the script.
"""

import importlib.util
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).with_name("jade_rename.py")


def load_module():
    spec = importlib.util.spec_from_file_location("jade_rename", SCRIPT)
    assert spec and spec.loader, "jade_rename.py is missing"
    mod = importlib.util.module_from_spec(spec)
    sys.modules["jade_rename"] = mod
    spec.loader.exec_module(mod)
    return mod


GIT_ENV = {
    **os.environ,
    "GIT_AUTHOR_NAME": "t",
    "GIT_AUTHOR_EMAIL": "t@example.invalid",
    "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.invalid",
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_SYSTEM": os.devnull,
}


def git(root, *args):
    return subprocess.run(
        ["git", *args], cwd=root, env=GIT_ENV, check=True, capture_output=True, text=True
    ).stdout


class Repo:
    """A throwaway git repo: `files` are committed, `untracked` are not."""

    def __init__(self, files, untracked=None):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        git(self.root, "init", "-q")
        self.write_all(files)
        git(self.root, "add", "-A")
        git(self.root, "commit", "-q", "-m", "init")
        self.write_all(untracked or {})

    def write_all(self, files):
        for rel, content in files.items():
            p = self.root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(content if isinstance(content, bytes) else content.encode("utf-8"))

    def read(self, rel):
        return (self.root / rel).read_bytes().decode("utf-8")

    def run(self, *args):
        r = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), "--root", str(self.root), *args],
            capture_output=True,
            text=True,
        )
        return r.returncode, r.stdout + r.stderr

    def snapshot(self):
        out = {}
        for p in sorted(self.root.rglob("*")):
            if ".git" in p.relative_to(self.root).parts or not p.is_file():
                continue
            out[str(p.relative_to(self.root))] = p.read_bytes()
        return out

    def commit_all(self):
        git(self.root, "add", "-A")
        git(self.root, "commit", "-q", "-m", "more", "--allow-empty")

    def cleanup(self):
        self._tmp.cleanup()


class ModuleCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.jr = load_module()

    def rn(self, text, path="src/a.rs", **kw):
        return self.jr.rename_text(path, text, **kw)


class CaseMapping(ModuleCase):
    def test_three_cases(self):
        r = self.rn("athena Athena ATHENA")
        self.assertEqual(r.text, "jade Jade JADE")

    def test_identifiers_and_wire_names(self):
        cases = {
            "use athena_core::ids::DeckId;": "use jade_core::ids::DeckId;",
            "athena-sync-types": "jade-sync-types",
            "ATHENA_HEAVY_CASES=full": "JADE_HEAVY_CASES=full",
            "X-Athena-Sync-Version: 1": "X-Jade-Sync-Version: 1",
            "athena://study/Spanish": "jade://study/Spanish",
            "hello.athenaplugin": "hello.jadeplugin",
            "http://athena-media.localhost/a": "http://jade-media.localhost/a",
            "dataset.athenaPlay": "dataset.jadePlay",
            "const x = AthenaThing;": "const x = JadeThing;",
            "window.athena.call()": "window.jade.call()",
            '"athena/0.1.0"': '"jade/0.1.0"',
            r"b\"\x1a\nathena-scratch\"": r"b\"\x1a\njade-scratch\"",
        }
        for src, want in cases.items():
            with self.subTest(src=src):
                self.assertEqual(self.rn(src).text, want)

    def test_article_follows_the_new_word(self):
        self.assertEqual(self.rn("an Athena app").text, "a Jade app")
        self.assertEqual(self.rn("An athena app").text, "A jade app")
        self.assertEqual(self.rn("than athena").text, "than jade")  # not an article
        self.assertEqual(self.rn("an apple and Athena").text, "an apple and Jade")
        self.assertEqual(self.rn("under an athena: name").text, "under a jade: name")

    def test_mixed_case_is_an_error_not_a_guess(self):
        r = self.rn("ok\nthis AThena token")
        self.assertEqual(len(r.errors), 1)
        self.assertEqual(r.errors[0][0], 2)
        self.assertEqual(r.errors[0][1], "AThena")

    def test_nothing_to_do(self):
        r = self.rn("nothing here\nJade stays Jade")
        self.assertEqual(r.text, "nothing here\nJade stays Jade")
        self.assertFalse(r.replacements)

    def test_counts_by_form(self):
        r = self.rn("athena athena Athena ATHENA an Athena")
        self.assertEqual(r.replacements["lower"], 2)
        self.assertEqual(r.replacements["Title"], 2)
        self.assertEqual(r.replacements["UPPER"], 1)
        self.assertEqual(r.replacements["article"], 1)

    def test_line_endings_are_kept(self):
        self.assertEqual(self.rn("a athena\r\nb Athena\r\n").text, "a jade\r\nb Jade\r\n")


class Protected(ModuleCase):
    def test_persisted_names_stay(self):
        stay = [
            '"io.github.wobbblefoot.athena"',
            '"athena.appearance.v1"',
            '"athena.locale.v1"',
            '"athena.themes.v1"',
            '"athena.palette.recents"',
            '"athena.frame.sidebarCollapsed"',
            '"athena.frame.sidebarSetting"',
            "`athena.split.${key}`",
            '"athena.browser.view"',
            '"athenaUiPrefs"',
            '"athenaAddSticky"',
            '"athenaAddDecks"',
            '"athena.interop.other."',
            '"athena-theme"',
            '".athena-backup-"',
            '".athena-import-"',
            '".athena-tmp"',
            'n.starts_with(".athena-")',
            "~/.local/bin/athena-rustc-wrapper",
            "~/.local/lib/athena/sccache",
            "session `redesign-athena-ux-plan`",
        ]
        for src in stay:
            with self.subTest(src=src):
                r = self.rn(src)
                self.assertEqual(r.text, src)
                self.assertFalse(r.hits)

    def test_protection_is_per_span_not_per_line(self):
        r = self.rn('use athena_core; const K = "athena.locale.v1"; // Athena')
        self.assertEqual(r.text, 'use jade_core; const K = "athena.locale.v1"; // Jade')

    def test_lookahead_keeps_neighbours_renamed(self):
        self.assertEqual(self.rn("athena-themes athena-theme-x").text, "jade-themes jade-theme-x")
        self.assertEqual(self.rn(".athena-tmpfile").text, ".jade-tmpfile")
        self.assertEqual(self.rn("athena.locale.v2").text, "jade.locale.v2")

    def test_scoped_to_a_path(self):
        keychain = 'const SERVICE: &str = "athena-sync"; // athena-sync-server'
        inside = self.rn(keychain, path="app/src-tauri/src/sync_auth.rs")
        self.assertEqual(
            inside.text, 'const SERVICE: &str = "athena-sync"; // jade-sync-server'
        )
        outside = self.rn(keychain, path="app/src-tauri/src/other.rs")
        self.assertEqual(outside.text, 'const SERVICE: &str = "jade-sync"; // jade-sync-server')

    def test_scoped_cache_dir_move(self):
        cmd = "mv ~/.cache/athena-target ~/.cache/jade-target"
        self.assertEqual(self.rn(cmd, path="docs/orchestration/handoffs/MASTER_HANDOFF.md").text, cmd)
        self.assertEqual(
            self.rn(cmd, path="tools/agent-target.sh").text,
            "mv ~/.cache/jade-target ~/.cache/jade-target",
        )

    def test_brand_test_regex_is_not_weakened(self):
        line = r"        .filter(([, text]) => /\b(?:Jade|Athena)\b/.test(text))"
        r = self.rn(line, path="app/src/i18n/brand-name.test.ts")
        self.assertEqual(r.text, line)

    def test_owner_quotes_and_lore_stay(self):
        stay = [
            ("docs/DESIGN_SYSTEM.md", "the grey-green of Athena's owl"),
            ("docs/DESIGN_SYSTEM.md", "a barely visible page background in Athena's colours"),
            ("docs/DESIGN_SYSTEM.md", "an action colour: lore accurate colour for Athena"),
            ("docs/orchestration/notes/apple-designer.md", "leaves blue for an Athena colour"),
            ("docs/orchestration/notes/apple-designer.md", "with athena's own colour and black"),
            ("docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md", '"The UI for Athena is so clunky."'),
            ("docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md", "entralled by using Athena."),
        ]
        for path, src in stay:
            with self.subTest(src=src):
                self.assertEqual(self.rn(src, path=path).text, src)

    def test_name_history_phrases_stay(self):
        for src in [
            'the old name "Athena"',
            'The older name "Athena" survives',
            "formerly **Athena**",
            'renamed from "Athena" on 2026-11-30',
            "its former name Athena",
        ]:
            with self.subTest(src=src):
                self.assertEqual(self.rn(src, path="README.md").text, src)
        # but the bare old name in a sentence is renamed
        self.assertEqual(self.rn("Athena has no account").text, "Jade has no account")

    def test_pragma_protects_the_line_only(self):
        r = self.rn("legacy athena here // jade-rename: legacy\nnext athena line")
        self.assertEqual(r.text, "legacy athena here // jade-rename: legacy\nnext jade line")
        self.assertEqual(r.pragma_lines, [1])

    def test_paths_keep_protected_names_and_the_pragma(self):
        for path in [
            "themes/default.athena-theme",
            "fixtures/io.github.wobbblefoot.athena/settings.json",
            "x/athena old jade-rename: legacy.txt",
        ]:
            with self.subTest(path=path):
                self.assertIsNone(self.jr.rename_path(path))
        with self.assertRaises(ValueError):
            self.jr.rename_path("x/AThena.rs")
        # the rest of the path is still renamed
        self.assertEqual(
            self.jr.rename_path("athena-ui/io.github.wobbblefoot.athena.json"),
            "jade-ui/io.github.wobbblefoot.athena.json",
        )

    def test_protected_hits_are_counted_by_name(self):
        r = self.rn('"athena.locale.v1" "athena.themes.v1" ".athena-tmp"')
        self.assertEqual(sum(r.protected.values()), 3)


class SkipPaths(ModuleCase):
    def test_skipped(self):
        for p in [
            "docs/orchestration/LOG.md",
            "docs/orchestration/reports/P01.md",
            "docs/orchestration/plans/JADE-RENAME.md",
            "docs/orchestration/checkpoints/CP-01.md",
            "docs/orchestration/notes/ci-speed/after/x.txt",
            "docs/orchestration/notes/apple-designer-log.md",
            "docs/orchestration/notes/apple-designer-plan-3-mix.md",
            "docs/history/TECHNICAL_HISTORY.md",
            "tools/parity/anki-ref/rslib/src/x.rs",
            "tools/parity/anki-ref/ts/x.ts",
            "docs/ANSWERS_FOR_OPEN_QUESTIONS.md",
            "tools/rename/jade_rename.py",
        ]:
            with self.subTest(path=p):
                self.assertTrue(self.jr.is_skipped(p))

    def test_not_skipped(self):
        for p in [
            "docs/orchestration/notes/apple-designer.md",
            "docs/orchestration/notes/ci-speed-baseline.md",
            "docs/orchestration/handoffs/MASTER_HANDOFF.md",
            "docs/orchestration/BOARD.md",
            "docs/orchestration/briefs/x.md",
            "tools/gates/lib.sh",
            "tools/ci/changed-paths.sh",
            "crates/core/src/lib.rs",
        ]:
            with self.subTest(path=p):
                self.assertFalse(self.jr.is_skipped(p))


class HandEdits(ModuleCase):
    def test_applied_before_the_generic_rule(self):
        table = [("a.md", "keep the internal name Athena.", "use the product name.")]
        r = self.rn("x keep the internal name Athena. y Athena", path="a.md", hand_edits=table)
        self.assertEqual(r.text, "x use the product name. y Jade")
        self.assertEqual(r.hand_edits_applied, 1)

    def test_miss_is_a_noop(self):
        table = [("a.md", "sentence that is gone", "new")]
        r = self.rn("Athena", path="a.md", hand_edits=table)
        self.assertEqual(r.text, "Jade")
        self.assertEqual(r.hand_edits_applied, 0)

    def test_an_insertion_is_applied_once(self):
        table = [("a.md", "\n## Up\n", "\n### Old volumes\n\n## Up\n")]
        once = self.rn("x\n## Up\ny", path="a.md", hand_edits=table)
        self.assertEqual(once.text, "x\n### Old volumes\n\n## Up\ny")
        twice = self.rn(once.text, path="a.md", hand_edits=table)
        self.assertEqual(twice.text, once.text)
        self.assertEqual(twice.hand_edits_applied, 0)

    def test_the_real_table_is_idempotent_on_its_own_output(self):
        for path, old, new in self.jr.HAND_EDITS:
            with self.subTest(path=path, old=old[:40]):
                again = self.jr.rename_text(path, new, hand_edits=[(path, old, new)])
                self.assertEqual(again.text, new)

    def test_the_real_table_reports_no_miss_on_its_own_output(self):
        # a second --apply must not list an edit the first run made as "text not found"
        for path, old, new in self.jr.HAND_EDITS:
            with self.subTest(path=path, old=old[:40]):
                again = self.jr.rename_text(path, new, hand_edits=[(path, old, new)])
                self.assertEqual(again.hand_edits_missed, [])

    def test_an_edit_made_by_an_earlier_run_is_not_a_miss(self):
        table = [("a.md", "old sentence Athena", "new sentence")]
        r = self.rn("new sentence", path="a.md", hand_edits=table)
        self.assertEqual(r.hand_edits_missed, [])
        self.assertEqual(r.text, "new sentence")

    def test_other_path_is_untouched(self):
        table = [("a.md", "Athena stays", "x")]
        r = self.rn("Athena stays", path="b.md", hand_edits=table)
        self.assertEqual(r.text, "Jade stays")

    def test_the_real_table_is_clean_and_well_formed(self):
        self.assertTrue(self.jr.HAND_EDITS)
        for path, old, new in self.jr.HAND_EDITS:
            with self.subTest(path=path, old=old[:40]):
                self.assertNotEqual(old, new)
                # an empty `new` can't show a later run that it was applied: keep some context
                self.assertTrue(new, "a deletion must keep context around it")
                self.assertFalse(self.jr.is_skipped(path))
                # the edited text must pass --check as it is (no stray old name)
                r = self.jr.rename_text(path, new, hand_edits=[])
                self.assertEqual(r.hits, [], "new text still holds the old name")
                self.assertEqual(r.errors, [])


class BinaryAllowlist(ModuleCase):
    # Structural: checks the table against this repository's files, so a stale entry (a file
    # deleted, or regenerated without the old name) fails here instead of silently allowing a
    # future file at that path (JADE-RENAME-a R2 item 4).
    def test_each_entry_exists_is_binary_and_still_holds_the_old_name(self):
        root = SCRIPT.resolve().parents[2]
        self.assertTrue(self.jr.BINARY_ALLOWED)
        for path, reason in self.jr.BINARY_ALLOWED.items():
            with self.subTest(path=path):
                self.assertTrue(reason)
                self.assertTrue((root / path).is_file(), f"stale entry, the file is gone: {path}")
                _, kind = self.jr.read_text(root, path)
                self.assertNotEqual(kind, "text", f"a text file needs no entry: {path}")
                data = (root / path).read_bytes()
                self.assertIsNotNone(
                    self.jr.OLD_BYTES.search(data),
                    f"stale entry, the file no longer holds the old name: {path}",
                )


# A stand-in for docker: volumes are directories under $FAKE_VOLS. Like docker, `run -v name:...`
# creates a missing volume. `run ... sh -c SCRIPT` runs SCRIPT in plain sh with the mount points
# replaced by the stand-in directories; any other `run` (the backup job) is only logged. Compose
# `up` creates the project's volume, and `up -d` starts a server that creates its empty account
# database when there is none, as the real server does.
FAKE_DOCKER = r"""
import os, shlex, shutil, subprocess, sys
from pathlib import Path

vols = Path(os.environ["FAKE_VOLS"])
args = sys.argv[1:]
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write("docker " + shlex.join(args) + "\n")


def vol(name):
    (vols / name).mkdir(parents=True, exist_ok=True)
    return vols / name


if args[:2] == ["volume", "inspect"]:
    if (vols / args[2]).is_dir():
        sys.exit(0)
    print("Error: No such volume: " + args[2], file=sys.stderr)
    sys.exit(1)
if args[:2] == ["volume", "rm"]:
    if not (vols / args[2]).is_dir():
        sys.exit(1)
    shutil.rmtree(vols / args[2])
    sys.exit(0)
if args[0] == "compose":
    if "up" in args:
        new = vol(os.environ["FAKE_NEW"])
        if "-d" in args and not (new / "accounts.db").exists():
            (new / "accounts.db").write_bytes(b"created on start, no accounts")
    sys.exit(0)
if args[0] == "run":
    rest, mounts, i = args[1:], {}, 0
    while rest[i].startswith("-"):
        if rest[i] == "-v":
            src, dst = rest[i + 1].split(":")[:2]
            mounts[dst] = src if src.startswith("/") else str(vol(src))
            i += 2
        else:
            i += 1
    cmd = rest[i + 1 :]
    if cmd[:2] == ["sh", "-c"]:
        script = cmd[2]
        for dst in sorted(mounts, key=len, reverse=True):
            script = script.replace(dst, mounts[dst])
        sys.exit(subprocess.run(["sh", "-c", script]).returncode)
    sys.exit(0)
sys.exit(2)
"""


@unittest.skipUnless(shutil.which("sh"), "needs a POSIX sh")
class SelfHostingRecipe(ModuleCase):
    """The upgrade recipe the hand-edit table writes into docs/self-hosting.md, run whole in plain
    sh with docker and git replaced by stand-ins (JADE-RENAME-a R2 items 1 and 2)."""

    OLD = "deploy_athena-data"
    NEW = "deploy_jade-data"

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        t = Path(self._tmp.name)
        self.vols, self.deploy, self.log = t / "volumes", t / "deploy", t / "calls.log"
        bin_ = t / "bin"
        for d in (self.vols, self.deploy / "scripts", bin_):
            d.mkdir(parents=True)
        (self.deploy / "scripts/backup.sh").write_text("# stand-in\n")
        docker = bin_ / "docker"
        docker.write_text(f"#!{sys.executable} -I\n{FAKE_DOCKER}")
        git_ = bin_ / "git"
        git_.write_text('#!/bin/sh\necho "git $*" >> "$FAKE_LOG"\n')
        for f in (docker, git_):
            f.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{bin_}{os.pathsep}{os.environ.get('PATH', '')}",
            "PWD": str(self.deploy),
            "FAKE_VOLS": str(self.vols),
            "FAKE_LOG": str(self.log),
            "FAKE_NEW": self.NEW,
        }

    def tearDown(self):
        self._tmp.cleanup()

    def block(self, marker):
        """The one ```sh block of the recipe that contains `marker`."""
        edits = [new for p, _, new in self.jr.HAND_EDITS if "### Upgrading from before the rename" in new]
        self.assertEqual(len(edits), 1, "the recipe hand edit is missing")
        found = [b for b in re.findall(r"```sh\n(.*?)```", edits[0], re.DOTALL) if marker in b]
        self.assertEqual(len(found), 1, f"expected one recipe block with {marker!r}")
        return found[0]

    def migrate(self):
        return self.block("cp -a")

    def recover(self):
        return self.block("docker volume rm")

    def volume(self, name, files):
        d = self.vols / name
        d.mkdir()
        for rel, data in files.items():
            (d / rel).parent.mkdir(parents=True, exist_ok=True)
            (d / rel).write_bytes(data)

    def contents(self, name):
        d = self.vols / name
        if not d.is_dir():
            return None
        return {str(p.relative_to(d)): p.read_bytes() for p in sorted(d.rglob("*")) if p.is_file()}

    def run_block(self, block):
        self.log.write_text("")
        r = subprocess.run(
            ["sh", "-c", block], cwd=self.deploy, env=self.env, capture_output=True, text=True
        )
        return r.returncode, r.stdout + r.stderr, self.log.read_text().splitlines()

    def assertNotStarted(self, calls):
        self.assertFalse([c for c in calls if c.startswith("docker compose up -d")], calls)

    DATA = {"accounts.db": b"real accounts", "media/ab/cd": b"blob"}

    def test_good_case_copies_then_starts_the_new_server(self):
        self.volume(self.OLD, self.DATA)
        migrate = self.migrate()
        code, out, calls = self.run_block(migrate)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.contents(self.NEW), self.DATA)
        self.assertEqual(self.contents(self.OLD), self.DATA)
        self.assertEqual(calls[0], f"docker volume inspect {self.OLD}")
        at = {c: n for n, c in enumerate(calls)}
        backup = next(n for n, c in enumerate(calls) if "/backup.sh" in c)
        self.assertLess(at["docker compose build server"], at["docker compose stop server"])
        self.assertIn(f"-v {self.OLD}:/data", calls[backup])
        self.assertLess(backup, at["docker compose stop server"])
        self.assertLess(at["docker compose stop server"], at["docker compose up -d server"])

    def test_a_missing_old_volume_stops_before_anything_runs(self):
        # e.g. a `-p` or COMPOSE_PROJECT_NAME install, whose volume has another prefix
        self.volume("other_athena-data", self.DATA)
        migrate = self.migrate()
        code, out, calls = self.run_block(migrate)
        self.assertNotEqual(code, 0)
        self.assertIn("docker volume ls", out)
        self.assertEqual(calls, [f"docker volume inspect {self.OLD}"])
        self.assertIsNone(self.contents(self.OLD), "the recipe created an empty old volume")
        self.assertIsNone(self.contents(self.NEW))

    def test_an_empty_old_volume_is_refused_and_the_server_not_started(self):
        self.volume(self.OLD, {})
        migrate = self.migrate()
        code, out, calls = self.run_block(migrate)
        self.assertNotEqual(code, 0)
        self.assertIn("refusing", out)
        self.assertNotStarted(calls)
        self.assertEqual(self.contents(self.NEW), {})

    def test_a_new_volume_with_data_is_refused_and_kept(self):
        # the plain upgrade ran first: a new server started on an empty volume
        self.volume(self.OLD, self.DATA)
        fresh = {"accounts.db": b"created on start, no accounts"}
        self.volume(self.NEW, fresh)
        migrate = self.migrate()
        code, out, calls = self.run_block(migrate)
        self.assertNotEqual(code, 0)
        self.assertIn("refusing", out)
        self.assertNotStarted(calls)
        self.assertEqual(self.contents(self.NEW), fresh)
        self.assertEqual(self.contents(self.OLD), self.DATA)

    def test_recovery_after_the_plain_upgrade_backs_up_then_the_copy_succeeds(self):
        self.volume(self.OLD, self.DATA)
        self.volume(self.NEW, {"accounts.db": b"created on start, no accounts"})
        migrate, recover = self.migrate(), self.recover()
        code, out, calls = self.run_block(recover)
        self.assertEqual(code, 0, out)
        backup = next(n for n, c in enumerate(calls) if "--profile backup run" in c)
        self.assertLess(backup, calls.index(f"docker volume rm {self.NEW}"))
        self.assertIsNone(self.contents(self.NEW))
        code, out, _ = self.run_block(migrate)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.contents(self.NEW), self.DATA)

    def test_the_upgrades_section_points_to_the_recipe_before_the_plain_steps(self):
        text = "intro\n\n## Upgrades\n\n```sh\ngit pull\n```\n\n## Security checklist\n"
        out = self.jr.rename_text("docs/self-hosting.md", text).text
        pointer = out.index("(#upgrading-from-before-the-rename)")
        self.assertLess(out.index("## Upgrades"), pointer)
        self.assertLess(pointer, out.index("git pull"))
        self.assertLess(out.index("git pull"), out.index("### Upgrading from before the rename"))


class Cli(unittest.TestCase):
    def setUp(self):
        self.repos = []

    def tearDown(self):
        for r in self.repos:
            r.cleanup()

    def repo(self, files, untracked=None):
        r = Repo(files, untracked)
        self.repos.append(r)
        return r

    def test_check_lists_path_and_line_and_exits_1(self):
        r = self.repo({"src/a.rs": "ok\nuse athena_core;\n", "src/b.rs": "fine\n"})
        code, out = r.run("--check")
        self.assertEqual(code, 1)
        self.assertIn("src/a.rs:2", out)
        self.assertNotIn("src/b.rs", out)

    def test_check_passes_when_clean_or_protected_or_skipped(self):
        r = self.repo(
            {
                "src/a.rs": 'let k = "athena.locale.v1";\n',
                "docs/orchestration/LOG.md": "athena history\n",
                "src/p.rs": "kept athena // jade-rename: legacy\n",
                "tools/rename/x.py": "athena\n",
                "src/c.rs": "Jade\n",
            }
        )
        code, out = r.run("--check")
        self.assertEqual(code, 0, out)

    def test_check_flags_a_path_with_the_old_name(self):
        r = self.repo({"packaging/icon/athena-icon.svg": "<svg/>\n"})
        code, out = r.run("--check")
        self.assertEqual(code, 1)
        self.assertIn("packaging/icon/athena-icon.svg", out)

    def test_check_flags_mixed_case(self):
        r = self.repo({"src/a.rs": "AThena\n"})
        code, out = r.run("--check")
        self.assertEqual(code, 1)
        self.assertIn("src/a.rs:1", out)

    def test_check_includes_untracked_files(self):
        r = self.repo({"src/a.rs": "ok\n"}, untracked={"src/new.rs": "athena\n"})
        code, out = r.run("--check")
        self.assertEqual(code, 1)
        self.assertIn("src/new.rs:1", out)

    def test_check_ignores_gitignored_files(self):
        r = self.repo({".gitignore": "target/\n", "src/a.rs": "ok\n"}, untracked={"target/x.txt": "athena\n"})
        code, out = r.run("--check")
        self.assertEqual(code, 0, out)

    def test_apply_renames_and_check_then_passes(self):
        r = self.repo(
            {
                "crates/core/src/lib.rs": "use athena_core::x;\n//! Athena core\n",
                "crates/core/Cargo.toml": 'name = "athena-core"\n',
                "src/keep.ts": 'const K = "athena.locale.v1"; // Athena\n',
            }
        )
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.read("crates/core/src/lib.rs"), "use jade_core::x;\n//! Jade core\n")
        self.assertEqual(r.read("crates/core/Cargo.toml"), 'name = "jade-core"\n')
        self.assertEqual(r.read("src/keep.ts"), 'const K = "athena.locale.v1"; // Jade\n')
        code, out = r.run("--check")
        self.assertEqual(code, 0, out)

    def test_apply_is_idempotent(self):
        r = self.repo({"a.rs": "athena Athena ATHENA\n", "b/c.md": "an Athena app\n"})
        self.assertEqual(r.run("--apply")[0], 0)
        r.commit_all()
        first = r.snapshot()
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.snapshot(), first)
        self.assertIn("0 files", out)

    def test_apply_is_deterministic(self):
        files = {f"d/{i}.rs": f"athena {i} Athena\n" for i in range(12)}
        a, b = self.repo(files), self.repo(files)
        a.run("--apply")
        b.run("--apply")
        self.assertEqual(a.snapshot(), b.snapshot())

    def test_apply_refuses_a_dirty_worktree(self):
        r = self.repo({"a.rs": "athena\n"}, untracked={"wip.txt": "x\n"})
        code, out = r.run("--apply")
        self.assertEqual(code, 2)
        self.assertIn("wip.txt", out)
        self.assertEqual(r.read("a.rs"), "athena\n")
        code, out = r.run("--apply", "--allow-dirty")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.read("a.rs"), "jade\n")

    def test_apply_refuses_a_modified_tracked_file(self):
        r = self.repo({"a.rs": "athena\n"})
        r.write_all({"a.rs": "athena changed\n"})
        code, out = r.run("--apply")
        self.assertEqual(code, 2)
        self.assertIn("a.rs", out)

    def test_dirty_list_names_a_staged_rename_once_by_its_new_path(self):
        r = self.repo({"old.rs": "x = 1\n"})
        git(r.root, "mv", "old.rs", "new.rs")
        code, out = r.run("--apply")
        self.assertEqual(code, 2)
        self.assertIn("new.rs", out)
        self.assertEqual(out.count(".rs"), 1)  # not also the old path, not a clipped one

    def test_dry_run_writes_nothing(self):
        r = self.repo({"a.rs": "athena\n", "x/athena-icon.svg": "athena\n"})
        before = r.snapshot()
        code, out = r.run("--apply", "--dry-run")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.snapshot(), before)
        self.assertIn("a.rs", out)

    def test_mixed_case_aborts_before_any_write(self):
        r = self.repo({"a.rs": "athena\n", "b.rs": "AThena\n"})
        code, out = r.run("--apply")
        self.assertEqual(code, 1)
        self.assertIn("b.rs:1", out)
        self.assertEqual(r.read("a.rs"), "athena\n")

    def test_files_are_renamed_with_git_mv(self):
        r = self.repo(
            {
                "packaging/icon/athena-icon.svg": "<svg><!-- Athena icon --></svg>\n",
                "packaging/icon/render.sh": "src=packaging/icon/athena-icon.svg\n",
            }
        )
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertFalse((r.root / "packaging/icon/athena-icon.svg").exists())
        self.assertEqual(r.read("packaging/icon/jade-icon.svg"), "<svg><!-- Jade icon --></svg>\n")
        self.assertEqual(r.read("packaging/icon/render.sh"), "src=packaging/icon/jade-icon.svg\n")
        status = git(r.root, "status", "--porcelain")
        self.assertIn("jade-icon.svg", status)
        self.assertNotIn("??", status)  # a git mv, so the new path is already known to git

    def test_a_file_named_after_a_persisted_name_keeps_its_name(self):
        r = self.repo({"themes/ocean.athena-theme": '{"format": "athena-theme"}\n'})
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.read("themes/ocean.athena-theme"), '{"format": "athena-theme"}\n')
        self.assertEqual(r.run("--check")[0], 0)

    def test_untracked_file_is_renamed_and_rewritten_too(self):
        r = self.repo({"a.rs": "ok\n"}, untracked={"x/athena-new.txt": "athena\n"})
        code, out = r.run("--apply", "--allow-dirty")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.read("x/jade-new.txt"), "jade\n")
        self.assertFalse((r.root / "x/athena-new.txt").exists())

    def test_binary_and_undecodable_files_are_left_alone_but_check_reports_them(self):
        png = b"\x89PNG\r\n\x1a\n\x00\x00athena\x00binary"
        latin = b"caf\xe9 athena\n"
        r = self.repo({"i/a.png": png, "i/b.txt": latin, "t.rs": "athena\n"})
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual((r.root / "i/a.png").read_bytes(), png)
        self.assertEqual((r.root / "i/b.txt").read_bytes(), latin)
        self.assertEqual(r.read("t.rs"), "jade\n")
        code, out = r.run("--check")
        self.assertEqual(code, 1, out)
        self.assertIn("i/a.png", out)
        self.assertIn("i/b.txt", out)

    def test_check_scans_binary_bytes_in_any_case_with_an_explicit_allowlist(self):
        r = self.repo(
            {
                "i/upper.bin": b"\x00\x01ATHENA\x00",
                "i/clean.bin": b"\x00\x01jade\x00",
                "crates/core/src/sync_client/testdata/ca.der": b"\x30\x00Athena test CA",
                "crates/core/src/sync_client/testdata/leaf.der": b"\x30\x00athena leaf",
                "docs/orchestration/reports/assets/x.bin": b"\x00athena",  # a skip path
            }
        )
        code, out = r.run("--check")
        self.assertEqual(code, 1, out)
        self.assertIn("i/upper.bin", out)
        for quiet in ("clean.bin", ".der", "reports/"):
            self.assertNotIn(quiet, out)

    def test_check_finds_the_old_name_in_utf16_files_in_any_case(self):
        # Windows resource and registry exports are often UTF-16, which a byte search for the
        # ASCII name misses (JADE-RENAME-a R2 item 3).
        r = self.repo(
            {
                "w/le.reg": "﻿Name=ATHENA\r\n".encode("utf-16-le"),
                "w/be.txt": "﻿Name=Athena\r\n".encode("utf-16-be"),
                "w/le-no-bom.bin": "x athena y".encode("utf-16-le"),
                "w/clean16.txt": "﻿Name=Jade\r\n".encode("utf-16-le"),
            }
        )
        code, out = r.run("--check")
        self.assertEqual(code, 1, out)
        for hit in ("w/le.reg", "w/be.txt", "w/le-no-bom.bin"):
            self.assertIn(hit, out)
        self.assertNotIn("clean16", out)

    def test_skip_paths_are_untouched_by_apply(self):
        files = {
            "docs/orchestration/LOG.md": "athena log\n",
            "docs/orchestration/reports/R.md": "Athena report\n",
            "tools/parity/anki-ref/ts/a.ts": "athena\n",
            "docs/ANSWERS_FOR_OPEN_QUESTIONS.md": "Athena\n",
            "live.md": "Athena\n",
        }
        r = self.repo(files)
        self.assertEqual(r.run("--apply")[0], 0)
        for p, content in files.items():
            if p != "live.md":
                self.assertEqual(r.read(p), content, p)
        self.assertEqual(r.read("live.md"), "Jade\n")

    def test_file_mode_is_kept(self):
        r = self.repo({"run.sh": "#!/bin/sh\necho athena\n"})
        os.chmod(r.root / "run.sh", 0o755)
        git(r.root, "update-index", "--chmod=+x", "run.sh")
        git(r.root, "commit", "-q", "-m", "x")
        self.assertEqual(r.run("--apply")[0], 0)
        self.assertTrue(os.access(r.root / "run.sh", os.X_OK))

    def test_hand_edit_missing_is_reported_not_fatal(self):
        r = self.repo({"CLAUDE.md": "Athena\n"})
        code, out = r.run("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual(r.read("CLAUDE.md"), "Jade\n")
        self.assertIn("hand-edit", out)

    def test_report_lists_pragmas_protected_and_counts(self):
        r = self.repo(
            {
                "a.rs": 'x athena // jade-rename: legacy\nlet k = "athena.locale.v1";\nathena Athena\n',
                "docs/orchestration/LOG.md": "athena\n",
            }
        )
        code, out = r.run("--report")
        self.assertEqual(code, 0, out)
        self.assertIn("a.rs:1", out)  # the pragma line
        self.assertIn("persisted", out.lower())  # a protected group is named
        self.assertIn("skip", out.lower())
        self.assertIn("lower", out)
        self.assertEqual(r.read("a.rs").count("athena"), 3)  # report never writes

    def test_report_flags_quoted_names_that_look_persisted(self):
        r = self.repo({"a.ts": 'const K = "athena.newkey.v1"; const E = "athenaFoo"; use athena_core;\n'})
        code, out = r.run("--report")
        self.assertEqual(code, 0, out)
        self.assertIn("a.ts:1  athena.newkey.v1", out)
        self.assertIn("a.ts:1  athenaFoo", out)
        self.assertNotIn("athena_core\n", out)

    def test_a_plain_directory_without_git_is_renamed_too(self):
        plain = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(plain, ignore_errors=True))
        (plain / "p").mkdir()
        (plain / "p/athena-icon.svg").write_text("Athena\n")
        (plain / "p/a.rs").write_text("use athena_core;\n")
        proc = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), "--root", str(plain), "--apply"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertEqual((plain / "p/jade-icon.svg").read_text(), "Jade\n")
        self.assertEqual((plain / "p/a.rs").read_text(), "use jade_core;\n")
        self.assertFalse((plain / "p/athena-icon.svg").exists())

    def test_cli_works_from_a_subdirectory_without_root(self):
        r = self.repo({"a/b.rs": "athena\n"})
        proc = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), "--check"],
            cwd=r.root / "a",
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertIn("a/b.rs:1", proc.stdout + proc.stderr)


if __name__ == "__main__":
    unittest.main()
