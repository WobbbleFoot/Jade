"""Real Anki imports Athena-exported IO packages (written by the io_tests round trips).

    ATHENA_EXPORT_DIR=$PWD/target/export cargo nextest run -p athena-core io_note_round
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
        assert nt["originalStockKind"] == 6 or nt["name"].startswith("Image Occlusion"), nt["name"]
        io = col.get_image_occlusion_note(nid)
        assert "heart.png" in note.fields[1], note.fields
        assert os.path.exists(os.path.join(col.media.dir(), "heart.png"))
        assert len(note.card_ids()) == 3, len(note.card_ids())
        print("ok", os.path.basename(path), io.note.header if hasattr(io, "note") else "")
        col.close()
