"""Writes a REAL Anki (anki PyPI package) Image Occlusion deck export:
`crates/testkit/fixtures/parity/packages/io.apkg` plus `io.json` (the expected values).

    python3 -I tools/parity/gen_io_package.py <out_dir>   # out_dir = .../fixtures/parity/packages

The image is a fixed 1x1 PNG; masks use Anki's own text syntax (one `oi=1` = hide all, guess one).
"""

import base64
import json
import os
import sys
import tempfile

from anki.collection import Collection, ExportAnkiPackageOptions
from anki.import_export_pb2 import ExportLimit

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
OCCLUSIONS = (
    "{{c1::image-occlusion:rect:left=.125:top=.25:width=.25:height=.125:oi=1}}<br>"
    "{{c1::image-occlusion:rect:left=.5:top=.5:width=.25:height=.125:oi=1}}<br>"
    "{{c2::image-occlusion:ellipse:left=.5:top=.25:rx=.0625:ry=.125:oi=1}}"
)


def main(out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "io.anki2"))
        img = os.path.join(tmp, "heart.png")
        with open(img, "wb") as f:
            f.write(PNG)
        ntid = col.models.by_name("Image Occlusion")
        ntid = ntid["id"] if ntid else col.add_image_occlusion_notetype() or col.models.by_name("Image Occlusion")["id"]
        col.add_image_occlusion_note(ntid, img, OCCLUSIONS, "<b>Heart</b>", "see p. 4", ["anatomy"])
        nid = col.find_notes("")[0]
        note = col.get_note(nid)
        expected = {
            "guid": note.guid,
            "fields": list(note.fields),
            "tags": list(note.tags),
            "cards": len(note.card_ids()),
            "image_sha1_input": base64.b64encode(PNG).decode(),
            "notetype": col.models.get(note.mid)["name"],
        }
        col.export_anki_package(
            out_path=os.path.join(out_dir, "io.apkg"),
            options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
            limit=ExportLimit(),
        )
        col.close()
    with open(os.path.join(out_dir, "io.json"), "w") as f:
        json.dump(expected, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
