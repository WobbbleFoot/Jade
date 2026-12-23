"""Real Anki imports Jade-exported IO packages (written by the io_tests round trips).

    JADE_EXPORT_DIR=$PWD/target/export cargo nextest run -p jade-core io_note_round io_shapes
    python3 -I tools/parity/check_io_import.py target/export
"""

import glob
import os
import sys
import tempfile

from anki.collection import Collection, ImportAnkiPackageRequest
from anki.import_export_pb2 import ImportAnkiPackageOptions

files = sorted(glob.glob(os.path.join(sys.argv[1], "io-*.apkg")))
assert files, "no io-*.apkg files found"
for path in files:
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "c.anki2"))
        col.import_anki_package(ImportAnkiPackageRequest(package_path=os.path.abspath(path), options=ImportAnkiPackageOptions()))
        nid = col.find_notes("")[0]
        note = col.get_note(nid)
        nt = col.models.get(note.mid)
        assert nt["originalStockKind"] == 6, (nt["originalStockKind"], nt["name"])
        io = col.get_image_occlusion_note(nid)
        assert "heart.png" in note.fields[1], note.fields
        assert os.path.exists(os.path.join(col.media.dir(), "heart.png"))
        assert len(note.card_ids()) == 3, len(note.card_ids())
        print("ok", os.path.basename(path), io.note.header if hasattr(io, "note") else "")
        col.close()

# IO-PARITY: `io_shapes.apkg` opened in Jade, saved and exported. Anki reads the same masks, but for
# two things: the stale polygon's points now lie at its left/top, and `oi` is the note's, not a mask's.
saved = os.path.join(sys.argv[1], "shapes.apkg")
with tempfile.TemporaryDirectory() as tmp:
    col = Collection(os.path.join(tmp, "c.anki2"))
    col.import_anki_package(ImportAnkiPackageRequest(package_path=os.path.abspath(saved), options=ImportAnkiPackageOptions()))
    nid = col.find_notes("")[0]
    got = {
        (o.ordinal, s.shape, tuple((p.name, p.value) for p in s.properties))
        for o in col.get_image_occlusion_note(nid).note.occlusions
        for s in o.shapes
    }
    oi = ("oi", "1")
    want = {
        (0, "text", (("left", ".75"), ("top", ".1"), ("text", "Vein"), ("scale", "2."), ("fs", ".05"), oi)),
        (1, "rect", (("left", ".5"), ("top", ".1"), ("angle", "1250"), ("width", ".2"), ("height", ".1"), oi)),
        (2, "ellipse", (("left", ".1"), ("top", ".1"), ("rx", ".1"), ("ry", ".1"), ("fill", "#00ff00"), oi)),
        (3, "polygon", (("left", ".6"), ("top", ".6"), ("points", ".6,.6 .8,.6 .8,.8"), oi)),
        (4, "rect", (("left", ".1"), ("top", ".8"), ("width", ".1"), ("height", ".1"), oi)),
    }
    assert got == want, got ^ want
    assert len(col.get_note(nid).card_ids()) == 4
    print("ok", os.path.basename(saved))
    col.close()
