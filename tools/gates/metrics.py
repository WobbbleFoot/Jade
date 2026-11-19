"""Updates docs/orchestration/metrics.json from the last full gate run (master only, at merge).

Reads target/gates/counts.env (G1) and target/gates/bundle.env (G7), counts contract stubs, and
records gate first-try results when called with --gate-result <step> <PASS|FAIL>.
Usage: python3 -I tools/gates/metrics.py update [--merge <step> <sha>]
       python3 -I tools/gates/metrics.py gate-result <step> <pass|fail>
"""
import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
METRICS = ROOT / "docs/orchestration/metrics.json"
GATES = ROOT / "target/gates"


def load() -> dict:
    return json.loads(METRICS.read_text()) if METRICS.exists() else {}


def env(path: pathlib.Path) -> dict:
    if not path.exists():
        return {}
    return {k: int(v) for k, v in (l.split("=", 1) for l in path.read_text().split() if "=" in l)}


def stubs() -> dict:
    core = "".join(p.read_text() for p in (ROOT / "crates/core/src").rglob("*.rs"))
    cmds = "".join(p.read_text() for p in (ROOT / "app/src-tauri/src").rglob("*.rs"))
    return {
        "core": len(re.findall(r'stub!\("P', core)),
        "value": len(re.findall(r"STUB\(P", core)),
        "commands": len(re.findall(r'stub!\("P', cmds)),
    }


def main() -> None:
    m = load()
    cmd = sys.argv[1] if len(sys.argv) > 1 else "update"
    if cmd == "update":
        c = env(GATES / "counts.env")
        b = env(GATES / "bundle.env")
        tests = m.setdefault("tests", {})
        for key, var in (("rust", "RUST_TESTS"), ("vitest", "VITEST_TESTS"), ("e2e", "E2E_TESTS")):
            if var in c:
                tests[key] = c[var]
        ign = m.setdefault("ignored", {})
        if "IGNORED_RUST" in c:
            ign["rust"] = c["IGNORED_RUST"]
        if "SKIPPED_TS" in c:
            ign["ts"] = c["SKIPPED_TS"]
        if "BUNDLE_BYTES" in b:
            m.setdefault("bundle", {})["bytes"] = b["BUNDLE_BYTES"]
        m["stubs"] = stubs()
        if len(sys.argv) >= 5 and sys.argv[2] == "--merge":
            m.setdefault("merges", []).append({"step": sys.argv[3], "sha": sys.argv[4]})
        m["updated"] = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%MZ")
    elif cmd == "gate-result":
        step, result = sys.argv[2], sys.argv[3].lower()
        g = m.setdefault("gate_first_try", {})
        g.setdefault(step, result)  # only the first attempt counts
    else:
        sys.exit(f"unknown command {cmd}")
    METRICS.write_text(json.dumps(m, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
