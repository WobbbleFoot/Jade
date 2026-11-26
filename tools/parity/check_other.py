"""Cross-check (P08.07, A-P08.04): add-on keys on note types, decks and presets survive
real Anki -> Athena -> real Anki.

  python3 -I tools/parity/check_other.py make  target/p0807
  ATHENA_OTHER_DIR=$PWD/target/p0807 cargo nextest run -p athena-core other_blobs_for_the_anki_cross_check
  python3 -I tools/parity/check_other.py check target/p0807

`make` builds an Anki 26.09.4 collection whose "Basic" note type, deck "AddonDeck" and its
preset carry add-on keys, and exports it as anki-addon-latest.apkg / anki-addon-legacy.apkg.
`check` imports every athena-addon-*.apkg into a fresh Anki collection and checks the keys.
"""

import os
import sys
import tempfile

from anki.collection import (
    Collection,
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
)
from anki.import_export_pb2 import ExportLimit

NOTETYPE_KEY = ("myAddonNotetype", {"enabled": True, "n": 3})
DECK_KEY = ("myAddonDeck", "deck-setting")
PRESET_KEY = ("myAddonPreset", [1, 2, 3])


def make(out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    tmp = tempfile.mkdtemp()
    col = Collection(os.path.join(tmp, "src.anki2"))
    nt = col.models.by_name("Basic")
    nt[NOTETYPE_KEY[0]] = NOTETYPE_KEY[1]
    col.models.update_dict(nt)
    did = col.decks.id("AddonDeck")
    conf_id = col.decks.add_config_returning_id("AddonPreset")
    conf = col.decks.get_config(conf_id)
    conf[PRESET_KEY[0]] = PRESET_KEY[1]
    col.decks.update_config(conf)
    deck = col.decks.get(did)
    deck[DECK_KEY[0]] = DECK_KEY[1]
    deck["conf"] = conf_id
    col.decks.save(deck)
    note = col.new_note(nt)
    note["Front"] = "addon"
    col.add_note(note, did)
    for legacy, name in ((False, "latest"), (True, "legacy")):
        col.export_anki_package(
            out_path=os.path.join(out_dir, f"anki-addon-{name}.apkg"),
            options=ExportAnkiPackageOptions(
                with_scheduling=True, with_deck_configs=True, with_media=False, legacy=legacy
            ),
            limit=ExportLimit(whole_collection={}),
        )
    col.close()
    print("wrote anki-addon-latest.apkg, anki-addon-legacy.apkg")


def check(out_dir: str) -> None:
    failed = False
    files = sorted(f for f in os.listdir(out_dir) if f.startswith("athena-addon-"))
    if not files:
        sys.exit("no athena-addon-*.apkg (run the Rust test with ATHENA_OTHER_DIR first)")
    for name in files:
        tmp = tempfile.mkdtemp()
        col = Collection(os.path.join(tmp, "dst.anki2"))
        col.import_anki_package(
            ImportAnkiPackageRequest(
                package_path=os.path.join(out_dir, name),
                options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
            )
        )
        problems = []
        # The note's own note type (the import may add it as "Basic+" next to the stock one).
        nid = col.find_notes("Front:addon")[0]
        nt = col.get_note(nid).note_type()
        if nt.get(NOTETYPE_KEY[0]) != NOTETYPE_KEY[1]:
            problems.append(f"note type key: {nt.get(NOTETYPE_KEY[0])!r}")
        deck = col.decks.by_name("AddonDeck")
        if deck is None or deck.get(DECK_KEY[0]) != DECK_KEY[1]:
            problems.append(f"deck key: {deck and deck.get(DECK_KEY[0])!r}")
        conf = col.decks.config_dict_for_deck_id(deck["id"]) if deck else {}
        if conf.get(PRESET_KEY[0]) != PRESET_KEY[1]:
            problems.append(f"preset key: {conf.get(PRESET_KEY[0])!r}")
        col.close()
        print(f"{name}: {'OK' if not problems else 'FAIL'}")
        for p in problems:
            print("  " + p)
        failed |= bool(problems)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    {"make": make, "check": check}[sys.argv[1]](sys.argv[2])
