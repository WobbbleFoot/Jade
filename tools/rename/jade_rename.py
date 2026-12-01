#!/usr/bin/env python3
"""JADE-RENAME: rename the old product name to Jade across the repository, deterministically.

Standard library only; run it as `python3 -I tools/rename/jade_rename.py <mode>` from anywhere
inside the repository (or pass --root). It works on `git ls-files -co --exclude-standard`, so
tracked and new, not-ignored files are both covered. --apply never rewrites binary or non-UTF-8
files; --check searches their raw bytes for the old name in any case, as ASCII/UTF-8, UTF-16LE or
UTF-16BE, and reports the hits apart from BINARY_ALLOWED. Compressed contents (zip, gzip, PNG text
chunks) are not unpacked, so a name inside them is not found.

Modes
  --apply [--dry-run] [--allow-dirty]   rewrite the files and `git mv` the paths. Refuses a dirty
                                        worktree (exit 2) so a commit of the result holds only the
                                        rename. --dry-run lists what would change and writes nothing.
  --check                               exit 1 and list `path:line` for every match that is not
                                        allowlisted (and for every path that still has the old name).
  --report                              counts per rule, the protected hits, the pragma lines, the
                                        hand-edit hits and misses. Writes nothing.
Exit codes: 0 ok, 1 violations or an unrenameable token (nothing is written), 2 refused or usage.

Rules, in order, per file
  1. Skip paths (SKIP_PATHS): history records and tool output are never rewritten.
  2. Hand edits (HAND_EDITS): exact (path, old, new) sentences the generic rule would turn into
     nonsense. A miss is a no-op (and is listed), so the script reruns on a diverged branch.
  3. Protected spans (PROTECTED): persisted names that part b migrates, machine-local paths,
     lore and owner quotes, each optionally scoped to path globs. A line carrying the pragma
     `jade-rename: legacy` is protected whole.
  4. The generic rule: every other `athena` (any case, any position, so `athena_core`,
     `ATHENA_X`, `X-Athena-`, `.athenaplugin`, `athenaFoo`) becomes `jade` / `Jade` / `JADE`, case
     preserved. "an Athena" becomes "a Jade". A mixed-case token such as `AThena` is an error.
  5. A path with the old name in it is renamed the same way (`git mv` when tracked).
Generated files (Cargo.lock, bindings.ts, public-api.txt, the sync schema) are text-renamed here;
regenerate them afterwards (see the JADE-RENAME plan, "Freeze, for a").
"""

from __future__ import annotations

import argparse
import fnmatch
import os
import re
import subprocess
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

PRAGMA = "jade-rename: legacy"
OLD = re.compile(r"athena", re.IGNORECASE)
# The old name in the raw bytes of a binary or non-UTF-8 file: ASCII/UTF-8, UTF-16LE, UTF-16BE.
OLD_BYTES = re.compile(
    b"|".join(re.escape("athena".encode(enc)) for enc in ("ascii", "utf-16-le", "utf-16-be")),
    re.IGNORECASE,
)
_ARTICLE = re.compile(r"(?<![\w])([Aa])n([ \t]+)\Z")
_BINARY_SNIFF = 8192

# --- Rule 1: skip paths (prefix match on the repo-relative path) -------------------------------
SKIP_PATHS: tuple[str, ...] = (
    "docs/orchestration/LOG.md",
    "docs/orchestration/reports/",
    "docs/orchestration/plans/",
    "docs/orchestration/checkpoints/",
    "docs/orchestration/notes/ci-speed/",  # recorded tool output
    # Records that quote the owner and past commands verbatim; notes/apple-designer.md is living.
    "docs/orchestration/notes/apple-designer-log.md",
    "docs/orchestration/notes/apple-designer-plan-",
    "docs/history/",
    "tools/parity/anki-ref/",  # Anki's own source, read-only
    "docs/ANSWERS_FOR_OPEN_QUESTIONS.md",  # the owner's record
    "tools/rename/",  # this script and its tests spell the old name on purpose
)


def is_skipped(path: str) -> bool:
    return any(path.startswith(p) for p in SKIP_PATHS)


# Binary or non-UTF-8 files --check may find the old name in; --apply never rewrites such files.
BINARY_ALLOWED: dict[str, str] = {
    "crates/core/src/sync_client/testdata/ca.der": "a test certificate: the name is in its signed fields",
    "crates/core/src/sync_client/testdata/leaf.der": "a test certificate: the name is in its signed fields",
}


# --- Rule 3: protected spans ---------------------------------------------------------------------
@dataclass(frozen=True)
class Protect:
    name: str
    rx: re.Pattern[str]
    paths: tuple[str, ...] | None  # fnmatch globs on the repo-relative path; None = everywhere
    reason: str

    def applies(self, path: str) -> bool:
        return self.paths is None or any(fnmatch.fnmatchcase(path, g) for g in self.paths)


def _p(name: str, pattern: str, reason: str, paths: tuple[str, ...] | None = None) -> Protect:
    return Protect(name, re.compile(pattern), paths, reason)


PROTECTED: tuple[Protect, ...] = (
    _p(
        "persisted: app id",
        r"io\.github\.wobbblefoot\.athena\b",
        "the bundle id; it names every profile's data folder. BRAND-JADE-b2 flips it with the "
        "folder migration",
    ),
    _p(
        "persisted: localStorage keys",
        r"athena\.(?:appearance\.v1|locale\.v1|themes\.v1|palette\.recents"
        r"|frame\.sidebarCollapsed|frame\.sidebarSetting|split\.|browser\.view)",
        "saved webview preferences; JADE-RENAME-b reads the old key and writes the new one "
        "(apple-designer's h2 owns appearance)",
    ),
    _p(
        "persisted: collection config keys",
        r"athena(?:UiPrefs|AddSticky|AddDecks)\b|athena\.interop\.other\.",
        "keys inside users' collections; migration 0003 in JADE-RENAME-b",
    ),
    _p(
        "persisted: theme file format",
        r"athena-theme(?![\w-])",
        "theme files users export and share; part b reads both and writes jade-theme",
    ),
    _p(
        "persisted: temp-file prefixes",
        r"\.athena-(?:backup-|import-|tmp(?![\w-])|(?=[\"']))",  # the last: a bare `".athena-"` prefix test
        "stale-file sweepers must still recognise them; part b adds the new prefix",
    ),
    _p(
        "persisted: keychain service",
        r'(?<=")athena-sync(?=")',
        "the OS keychain entry name; BRAND-JADE-b2 re-keys it",
        ("app/src-tauri/src/sync_auth.rs",),
    ),
    _p(
        "machine-local paths",
        r"athena-rustc-wrapper|(?<=\.local/lib/)athena(?=/)",
        "the owner's machine keeps these names; they are not in the repository",
    ),
    _p(
        "machine-local: cache dir move",
        r"(?<=\.cache/)athena-target",
        "the command that moves the old build-cache directory",
        ("docs/orchestration/handoffs/MASTER_HANDOFF.md",),
    ),
    _p(
        "session names",
        r"redesign-athena-ux-plan",
        "the name of a past session, used to find it",
    ),
    _p(
        "lore: the goddess and the colours",
        r"(?i:(?:\ban\s+)?athena(?:['\u2019]s)?\s+(?:own\s+)?(?:owl|colou?rs?|glow)\b"
        r"|lore accurate colou?r for athena(?: the Greek Goddess)?)",
        "A-NAME-JADE: the owner renamed the app, not the design motif (OPEN_QUESTIONS, "
        "JADE-RENAME: the goddess phrases stay)",
    ),
    _p(
        "owner quotes",
        r"The UI for Athena is so clunky|entralled by using Athena",
        "the owner's own words, verbatim",
        ("docs/orchestration/handoffs/*",),
    ),
    _p(
        "name history",
        r"(?i:(?:formerly|renamed from|(?:old|older|former|original) name)[\s:\"\u201c'`*(]*athena\b)",
        "a sentence that says what the product used to be called",
    ),
    _p(
        "brand test: old name is still rejected",
        r"\(\?:Jade\|Athena\)",
        "the catalogue test must keep rejecting the former name (answer 12: no test weakened)",
        ("app/src/i18n/brand-name.test.ts",),
    ),
)

# --- Rule 2: hand edits (path, old, new) ---------------------------------------------------------
# Each `new` must pass --check as written (tested): no stray old name outside a protected phrase.
# A `new` is never empty (tested): a deletion keeps context, so a later run sees it was applied.
HAND_EDITS: tuple[tuple[str, str, str], ...] = (
    (
        "CLAUDE.md",
        "kept in the `APP_NAME` constant; from 2026-11-30 also the internal name: the code, crates, "
        "docs and new work all say Jade, per `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` A-NAME-JADE and its "
        "amendments. Until step JADE-RENAME lands, existing crate, path and identifier names still "
        "read `athena-*`; use them as they are, and never rename them by hand. The older name "
        '"Athena" survives only in history records and the legacy names the migrations read)',
        "kept in the `APP_NAME` constant, and also the internal name: the code, crates, docs and new "
        "work all say Jade, per `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` A-NAME-JADE and its amendments. "
        'The older name "Athena" survives only in history records and the legacy names the '
        "migrations read)",
    ),
    (
        "README.md",
        "_Product name Jade (since 2026-11-30); the code and repository keep the internal name "
        "Athena._",
        "_Product name Jade (since 2026-11-30)._",
    ),
    (
        "docs/ARCHITECTURE.md",
        "(product name since 2026-11-30, A-NAME-JADE; **Athena** is the internal name of the code, "
        "crates and repository)",
        "(product name since 2026-11-30, A-NAME-JADE and its amendments; the code, crates and "
        "repository use the same name)",
    ),
    ("docs/KIT_README.md", "**Jade** (internal name Athena):", "**Jade**:"),
    (
        "docs/KIT_README.md",
        '(renamed from "Athena" on 2026-11-30; Athena stays the internal name)',
        '(renamed from "Athena" on 2026-11-30)',
    ),
    (
        "docs/SYNC_PROTOCOL.md",
        "_Wire identifiers such as the `X-Athena-Sync-Version` header keep the internal name Athena "
        "(A-NAME-JADE)._",
        "_Wire identifiers such as the `X-Jade-Sync-Version` header use the product name "
        "(A-NAME-JADE)._",
    ),
    (
        "docs/OPEN_QUESTIONS.md",
        '(1) "Athena" has had no trademark/domain/app-store check',
        '(1) the product name (renamed from "Athena" to "Jade" on 2026-11-30) has had no '
        "trademark/domain/app-store check",
    ),
    (
        "docs/orchestration/handoffs/MASTER_HANDOFF.md",
        "(inside the code too; existing `athena-*` names stay until step JADE-RENAME lands)",
        "(inside the code too)",
    ),
    (
        "docs/orchestration/handoffs/SECURITY_RESEARCHER_HANDOFF.md",
        "inside the code too since 2026-11-30 (existing crate and path names still read `athena-*` "
        "until step JADE-RENAME lands):",
        "inside the code too since 2026-11-30:",
    ),
    (
        "docs/orchestration/notes/platform.md",
        "- Kept internal: athena:// scheme, athena-card/media/plugin protocols, .athenaplugin, "
        "window.athena, X-Athena-Sync-Version, localStorage keys, keychain service, icon file name, "
        "binary athena-app, APP_ID.",
        "- Kept internal at the time: the scheme, protocol, plugin, SDK-global, header, icon and "
        "binary names (renamed by JADE-RENAME-a on 2026-11-30), and the localStorage keys, keychain "
        "service and APP_ID (JADE-RENAME-b and BRAND-JADE-b2).",
    ),
    (
        "docs/orchestration/notes/platform.md",
        "No literal Jade/Athena in `locales/en/*.json` (test).",
        "No literal product name (current or former) in `locales/en/*.json` (test).",
    ),
    (
        "docs/self-hosting.md",
        "\n## Upgrades\n\n",
        "\n## Upgrades\n\n"
        "Upgrading an install from before the product was named Jade? Skip the two commands below "
        "and\nfollow [Upgrading from before the rename](#upgrading-from-before-the-rename) "
        "instead, once.\n\n",
    ),
    (
        "docs/self-hosting.md",
        "\n## Security checklist\n",
        "\n### Upgrading from before the rename\n\n"
        "Installs from before the product was named Jade keep their data in the volume\n"
        "`deploy_athena-data`; the stack now uses `deploy_jade-data`. <!-- jade-rename: legacy -->\n"
        "The first upgrade after the rename replaces the plain upgrade above. Run it once, from "
        "`deploy/`,\nwhether or not you have already run `git pull`. Paste the whole block: it "
        "stops at the first\nfailure. It checks that the old volume exists, builds the new image "
        "while the server still runs,\nbacks up the old volume, stops the server, copies the data "
        "into the new volume and only then\nstarts the new server. The copy refuses an empty old "
        "volume, and a new volume that already holds\ndata (as `restore.sh` does).\n\n"
        "```sh\n"
        "(\n"
        "  set -eu\n"
        "  OLD=deploy_athena-data  # jade-rename: legacy\n"
        "  NEW=deploy_jade-data\n"
        '  docker volume inspect "$OLD" >/dev/null || {\n'
        '    echo "no volume $OLD: find the old volume with docker volume ls" >&2; exit 1; }\n'
        "  git pull\n"
        "  docker compose build server                       # the server keeps running\n"
        '  docker run --rm -v "$OLD":/data -v "$PWD/backups":/backups \\\n'
        '    -v "$PWD/scripts/backup.sh":/backup.sh:ro alpine:3 sh /backup.sh\n'
        "  docker compose stop server\n"
        "  docker compose up --no-start server               # creates the new, empty volume\n"
        '  docker volume inspect "$NEW" >/dev/null || {\n'
        '    echo "no volume $NEW: find the new volume with docker volume ls" >&2; exit 1; }\n'
        '  docker run --rm -v "$OLD":/from:ro -v "$NEW":/to alpine:3 sh -c \'\n'
        '    [ -n "$(ls -A /from)" ] || { echo "refusing: the old volume is empty" >&2; exit 1; }\n'
        '    [ -z "$(ls -A /to)" ] || { echo "refusing: the new volume is not empty" >&2; exit 1; }\n'
        "    cp -a /from/. /to/'\n"
        "  docker compose up -d server\n"
        "  docker compose ps server                          # wait for healthy, then sync a client\n"
        ")\n"
        "```\n\n"
        "Compose names volumes after the project: `deploy`, unless you use `-p` or "
        "`COMPOSE_PROJECT_NAME`.\nIf the first check fails, set `OLD` and `NEW` to the names "
        "`docker volume ls` shows, and pass the\nsame `-p` to every `docker compose` command. "
        "The backup goes to `deploy/backups`. It mounts the old\nvolume writable, as the backup "
        "job does, because SQLite cannot back up a WAL database from a\nread-only mount.\n\n"
        "If the copy refuses, the server stays stopped. An empty old volume means `OLD` names the "
        "wrong\nvolume. If the new volume is not empty and an earlier run of this block "
        "succeeded, you are done:\nyour data is in the new volume, so start it with "
        "`docker compose up -d server`. If the plain\nupgrade ran first instead, the new server "
        "started on an empty volume, which holds only what was\ncreated since. Back it up and "
        "remove it, then run the block above again:\n\n"
        "```sh\n"
        "(\n"
        "  set -eu\n"
        "  docker compose --profile backup run --rm backup   # keeps a copy of the new volume\n"
        "  docker compose rm -s -f server                    # the container that uses it\n"
        "  docker volume rm deploy_jade-data\n"
        ")\n"
        "```\n\n"
        "Keep the old volume until your clients have synced. Then remove it and the old image:\n"
        "`docker volume rm deploy_athena-data` and `docker image rm athena-sync-server:local`. "
        "<!-- jade-rename: legacy -->\n\n"
        "The rename also changes, for operators:\n\n"
        "* Backups: the rotation keeps `jade-*.tar.gz` and never prunes the old `athena-*.tar.gz`; "
        "<!-- jade-rename: legacy -->\n"
        "  delete those by hand once a `jade-*` backup exists.\n"
        "* Metrics: the Prometheus names changed from `athena_*` to `jade_*`; update your alerts. "
        "<!-- jade-rename: legacy -->\n"
        "* Sync: the protocol header is now `X-Jade-Sync-Version`. Upgrade the server and every "
        "client\n  together: a client and a server from either side of the rename refuse each "
        "other with `426`\n  (\"Please update\").\n\n"
        "## Security checklist\n",
    ),
)


# --- The generic rule ----------------------------------------------------------------------------
@dataclass
class FileResult:
    text: str
    replacements: Counter = field(default_factory=Counter)  # lower / Title / UPPER / article
    protected: Counter = field(default_factory=Counter)  # by Protect.name
    pragma_lines: list[int] = field(default_factory=list)
    hits: list[tuple[int, str]] = field(default_factory=list)  # unprotected matches (line, token)
    errors: list[tuple[int, str]] = field(default_factory=list)  # mixed-case tokens (line, token)
    hand_edits_applied: int = 0
    hand_edits_missed: list[str] = field(default_factory=list)
    # Renamed quoted names that look persisted (`"athena.x"`, `"athenaFoo"`): for --report review.
    persisted_like: list[tuple[int, str]] = field(default_factory=list)


_QUOTED_NAME = re.compile(r"""["'`](athena(?:[.:][\w.:-]+|[A-Z]\w*))["'`]""")


def _form(token: str) -> str | None:
    if token == "athena":
        return "lower"
    if token == "Athena":
        return "Title"
    if token == "ATHENA":
        return "UPPER"
    return None


_NEW = {"lower": "jade", "Title": "Jade", "UPPER": "JADE"}


def rename_text(
    path: str,
    text: str,
    *,
    hand_edits: tuple[tuple[str, str, str], ...] | list[tuple[str, str, str]] | None = None,
) -> FileResult:
    """The new text of one file, with the counts. Pure: no I/O."""
    res = FileResult(text)
    table = HAND_EDITS if hand_edits is None else hand_edits
    for p, old, new in table:
        if p != path:
            continue
        if old in new and new in text:
            continue  # an insertion that is already there: a second run changes nothing
        if old in text:
            text = text.replace(old, new, 1)
            res.hand_edits_applied += 1
        elif not (new and new in text):  # not found, and not applied by an earlier run either
            res.hand_edits_missed.append(old)
    protects = [p for p in PROTECTED if p.applies(path)]
    out: list[str] = []
    for lineno, line in enumerate(text.split("\n"), 1):
        if PRAGMA in line:
            if OLD.search(line):
                res.pragma_lines.append(lineno)
            out.append(line)
            continue
        if not OLD.search(line):
            out.append(line)
            continue
        spans = [(m.start(), m.end(), p.name) for p in protects for m in p.rx.finditer(line)]
        edits: list[tuple[int, int, str]] = []
        for m in OLD.finditer(line):
            span = next((s for s in spans if s[0] <= m.start() and m.end() <= s[1]), None)
            if span is not None:
                res.protected[span[2]] += 1
                continue
            token = m.group(0)
            form = _form(token)
            if form is None:
                res.errors.append((lineno, token))
                continue
            res.hits.append((lineno, token))
            res.replacements[form] += 1
            q = next((q for q in _QUOTED_NAME.finditer(line) if q.start(1) == m.start()), None)
            if q is not None:
                res.persisted_like.append((lineno, q.group(1)))
            edits.append((m.start(), m.end(), _NEW[form]))
            art = _ARTICLE.search(line[: m.start()])
            if art is not None and not any(s[0] <= art.start() < s[1] for s in spans):
                # "an Athena" -> "a Jade": drop the n of the article.
                n_at = art.start() + 1
                edits.append((n_at, n_at + 1, ""))
                res.replacements["article"] += 1
        for start, end, repl in sorted(edits, reverse=True):
            line = line[:start] + repl + line[end:]
        out.append(line)
    res.text = "\n".join(out)
    return res


def rename_path(path: str) -> str | None:
    """The new repo-relative path, or None when it has nothing to rename. Raises on a mixed-case
    token. The path is renamed like a line of text, so protected names and the pragma hold."""
    res = rename_text(path, path, hand_edits=())
    if res.errors:
        raise ValueError(f"mixed-case token {res.errors[0][1]!r} in path {path}")
    return None if res.text == path else res.text


# --- Repository access ---------------------------------------------------------------------------
def git(root: Path, *args: str) -> str:
    r = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"jade_rename: git {' '.join(args)} failed: {r.stderr.strip()}")
    return r.stdout


def repo_root(arg: str | None) -> Path:
    if arg:
        return Path(arg).resolve()
    out = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit("jade_rename: not inside a git repository (use --root)")
    return Path(out.stdout.strip())


def is_git(root: Path) -> bool:
    return (root / ".git").exists()


def list_files(root: Path) -> list[str]:
    """Tracked and untracked-not-ignored files. A plain directory (an export of main, for the
    determinism proof) has no git: every file in it counts."""
    if is_git(root):
        raw = git(root, "ls-files", "-co", "--exclude-standard", "-z")
        names = {p for p in raw.split("\0") if p}
    else:
        names = {
            str(p.relative_to(root).as_posix())
            for p in root.rglob("*")
            if p.is_file() or p.is_symlink()
        }
    return sorted(p for p in names if (root / p).is_file() and not (root / p).is_symlink())


def read_text(root: Path, path: str) -> tuple[str | None, str]:
    """(text, kind) where kind is 'text', 'binary' or 'undecodable'."""
    data = (root / path).read_bytes()
    if b"\0" in data[:_BINARY_SNIFF]:
        return None, "binary"
    try:
        return data.decode("utf-8"), "text"
    except UnicodeDecodeError:
        return None, "undecodable"


@dataclass
class Scan:
    results: dict[str, FileResult] = field(default_factory=dict)  # by old path, non-skipped text
    skipped: Counter = field(default_factory=Counter)  # skip rule -> files
    skipped_hits: Counter = field(default_factory=Counter)  # skip rule -> old-name occurrences
    binary: list[str] = field(default_factory=list)
    undecodable: list[str] = field(default_factory=list)
    binary_hits: list[str] = field(default_factory=list)  # binary/undecodable with the old name
    renames: dict[str, str] = field(default_factory=dict)
    path_errors: list[str] = field(default_factory=list)
    scanned: int = 0


def scan(root: Path, *, hand_edits: bool) -> Scan:
    sc = Scan()
    table = HAND_EDITS if hand_edits else ()
    for path in list_files(root):
        sc.scanned += 1
        rule = next((p for p in SKIP_PATHS if path.startswith(p)), None)
        text, kind = read_text(root, path)
        if rule is not None:
            sc.skipped[rule] += 1
            if text is not None:
                sc.skipped_hits[rule] += len(OLD.findall(text))
            continue
        try:
            new_path = rename_path(path)
        except ValueError as e:
            sc.path_errors.append(str(e))
            new_path = None
        if new_path is not None:
            sc.renames[path] = new_path
        if text is None:
            (sc.binary if kind == "binary" else sc.undecodable).append(path)
            if path not in BINARY_ALLOWED and OLD_BYTES.search((root / path).read_bytes()):
                sc.binary_hits.append(path)
            continue
        sc.results[path] = rename_text(path, text, hand_edits=table)
    return sc


# --- Modes ---------------------------------------------------------------------------------------
def mode_check(root: Path) -> int:
    sc = scan(root, hand_edits=False)
    bad: list[str] = []
    for path, res in sc.results.items():
        lines = sorted({n for n, _ in res.hits} | {n for n, _ in res.errors})
        bad += [f"{path}:{n}" for n in lines]
    bad += [f"{p}: path holds the old name" for p in sc.renames]
    bad += sc.path_errors
    bad += [f"{p}: binary or non-UTF-8 file holds the old name" for p in sc.binary_hits]
    for line in sorted(bad):
        print(line)
    if bad:
        print(f"jade_rename --check: {len(bad)} place(s) still hold the old name", file=sys.stderr)
        return 1
    print("jade_rename --check: clean")
    return 0


def _totals(sc: Scan) -> tuple[Counter, Counter, int, int, int]:
    rep, prot = Counter(), Counter()
    applied = 0
    for res in sc.results.values():
        rep.update(res.replacements)
        prot.update(res.protected)
        applied += res.hand_edits_applied
    changed = sum(1 for r in sc.results.values() if r.hits or r.hand_edits_applied)
    return rep, prot, changed, applied, sum(rep[k] for k in ("lower", "Title", "UPPER"))


def _missed(table: tuple[tuple[str, str, str], ...], sc: Scan) -> list[str]:
    out = []
    for p, old, _ in table:
        res = sc.results.get(p)
        # a miss is: the file is absent, or its text had no `old` (res.hand_edits_missed lists it)
        if res is None or old in res.hand_edits_missed:
            out.append(f"{p}: {old[:60]!r}")
    return sorted(set(out))


def mode_report(root: Path) -> int:
    sc = scan(root, hand_edits=True)
    rep, prot, changed, applied, total = _totals(sc)
    print(f"files scanned: {sc.scanned} (binary {len(sc.binary)}, undecodable {len(sc.undecodable)})")
    print("skip paths (preserved as they are):")
    for rule in SKIP_PATHS:
        print(f"  {rule}: {sc.skipped[rule]} files, {sc.skipped_hits[rule]} occurrences")
    print(f"generic rule: {total} replacements in {changed} files")
    for form in ("lower", "Title", "UPPER", "article"):
        print(f"  {form}: {rep[form]}")
    print("protected (kept as they are):")
    files_by_rule: dict[str, set[str]] = {}
    for path, res in sc.results.items():
        for name in res.protected:
            files_by_rule.setdefault(name, set()).add(path)
    for p in PROTECTED:
        scope = "everywhere" if p.paths is None else ", ".join(p.paths)
        print(f"  {p.name} [{scope}]: {prot[p.name]} in {len(files_by_rule.get(p.name, ()))} files")
    pragmas = [f"{path}:{n}" for path, res in sc.results.items() for n in res.pragma_lines]
    print(f"pragma lines ({PRAGMA}): {len(pragmas)}")
    for line in sorted(pragmas):
        print(f"  {line}")
    like = [(f"{p}:{n}", t) for p, r in sc.results.items() for n, t in r.persisted_like]
    print(f"review: quoted names renamed that may be stored somewhere ({len(like)}):")
    for where, token in sorted(like):
        print(f"  {where}  {token}")
    print(f"hand edits: {applied} applied of {len(HAND_EDITS)}")
    for line in _missed(HAND_EDITS, sc):
        print(f"  hand-edit no-op: {line}")
    print(f"file renames: {len(sc.renames)}")
    for old, new in sorted(sc.renames.items()):
        print(f"  {old} -> {new}")
    errors = [f"{p}:{n}: mixed-case token {t!r}" for p, r in sc.results.items() for n, t in r.errors]
    for e in sorted(errors + sc.path_errors):
        print(f"ERROR {e}")
    return 0


def dirty_files(root: Path) -> list[str]:
    if not is_git(root):
        return []
    raw =git(root, "status", "--porcelain", "-z", "--untracked-files=all")
    entries = [e for e in raw.split("\0") if e]
    out: list[str] = []
    i = 0
    while i < len(entries):
        e = entries[i]
        out.append(e[3:])
        # a rename or copy carries the original path as the next, status-less field
        i += 2 if e[0] in "RC" or e[1] in "RC" else 1
    return sorted(out)


def mode_apply(root: Path, *, dry_run: bool, allow_dirty: bool) -> int:
    if not dry_run and not allow_dirty:
        dirty = dirty_files(root)
        if dirty:
            print("jade_rename --apply: refusing a dirty worktree; commit or remove:", file=sys.stderr)
            for d in dirty:
                print(f"  {d}", file=sys.stderr)
            return 2
    sc = scan(root, hand_edits=True)
    errors = [f"{p}:{n}: mixed-case token {t!r}" for p, r in sc.results.items() for n, t in r.errors]
    errors += sc.path_errors
    targets = list(sc.renames.values())
    existing = set(list_files(root))
    errors += [f"{o} -> {n}: target exists" for o, n in sc.renames.items() if n in existing]
    errors += [f"two paths rename to {n}" for n in set(targets) if targets.count(n) > 1]
    if errors:
        for e in sorted(errors):
            print(f"ERROR {e}", file=sys.stderr)
        print("jade_rename --apply: nothing written", file=sys.stderr)
        return 1
    rep, _prot, changed, applied, total = _totals(sc)
    todo = sorted(p for p, r in sc.results.items() if r.hits or r.hand_edits_applied)
    if dry_run:
        for p in todo:
            print(f"would change {p}")
        for o, n in sorted(sc.renames.items()):
            print(f"would rename {o} -> {n}")
    else:
        for p in todo:
            (root / p).write_bytes(sc.results[p].text.encode("utf-8"))
        tracked = set(git(root, "ls-files", "-z").split("\0")) if is_git(root) else set()
        for old, new in sorted(sc.renames.items()):
            (root / new).parent.mkdir(parents=True, exist_ok=True)
            if old in tracked:
                git(root, "mv", old, new)
            else:
                os.replace(root / old, root / new)
    verb = "would change" if dry_run else "changed"
    print(
        f"jade_rename --apply: {verb} {changed} files, {total} replacements "
        f"(lower {rep['lower']}, Title {rep['Title']}, UPPER {rep['UPPER']}), "
        f"{rep['article']} article fixes, {applied} hand edits, {len(sc.renames)} file renames"
    )
    for line in _missed(HAND_EDITS, sc):
        print(f"hand-edit no-op (text not found): {line}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--report", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="with --apply: list, write nothing")
    ap.add_argument("--allow-dirty", action="store_true", help="with --apply: skip the clean-tree check")
    ap.add_argument("--root", help="repository root (default: the git toplevel of the cwd)")
    args = ap.parse_args(argv)
    if (args.dry_run or args.allow_dirty) and not args.apply:
        ap.error("--dry-run and --allow-dirty go with --apply")
    root = repo_root(args.root)
    if args.check:
        return mode_check(root)
    if args.report:
        return mode_report(root)
    return mode_apply(root, dry_run=args.dry_run, allow_dirty=args.allow_dirty)


if __name__ == "__main__":
    sys.exit(main())
