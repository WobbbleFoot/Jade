"""Writes a REAL Anki (anki PyPI package) Image Occlusion deck export:
`crates/testkit/fixtures/parity/packages/io.apkg` plus `io.json` (the expected values).

    python3 -I tools/parity/gen_io_package.py <out_dir>          # out_dir = .../fixtures/parity/packages
    python3 -I tools/parity/gen_io_package.py <out_dir> shapes   # io_shapes.apkg + io_shapes.json

The image of `io` is a fixed 1x1 PNG; masks use Anki's own text syntax (one `oi=1` = hide all, guess
one). `io_shapes` (IO-PARITY) is a plain 400x300 picture with one mask of every kind, written as
Anki's editor writes them (shapes/to-cloze.ts). `io_shapes_cards.json` beside it is Jade's rendering
of its cards, for the browser test; `real_anki_io_shapes_import_and_render` (io_tests.rs) pins it.
"""

import base64
import json
import os
import struct
import sys
import tempfile
import zlib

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


# c1 a rect turned 45 degrees; c2 an ellipse with a colour of its own; c3 a polygon whose points are
# stale (its group was moved: only left/top are new); c4 a rect without `oi`; c0 a label, no card.
SHAPES = (
    "{{c1::image-occlusion:rect:left=.5:top=.1:angle=1250:width=.2:height=.1:oi=1}}<br>"
    "{{c2::image-occlusion:ellipse:left=.1:top=.1:rx=.1:ry=.1:fill=#00ff00:oi=1}}<br>"
    "{{c3::image-occlusion:polygon:left=.6:top=.6:points=.1,.5 .3,.5 .3,.7:oi=1}}<br>"
    "{{c4::image-occlusion:rect:left=.1:top=.8:width=.1:height=.1}}<br>"
    "{{c0::image-occlusion:text:left=.75:top=.1:text=Vein:scale=2.:fs=.05:oi=1}}<br>"
)


def plain_png(width: int, height: int) -> bytes:
    """One flat light blue, 8-bit RGB."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = (b"\0" + b"\xc8\xdc\xff" * width) * height
    head = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


def write(out_dir: str, name: str, png: bytes, occlusions: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "io.anki2"))
        img = os.path.join(tmp, "heart.png")
        with open(img, "wb") as f:
            f.write(png)
        ntid = col.models.by_name("Image Occlusion")
        ntid = ntid["id"] if ntid else col.add_image_occlusion_notetype() or col.models.by_name("Image Occlusion")["id"]
        col.add_image_occlusion_note(ntid, img, occlusions, "<b>Heart</b>", "see p. 4", ["anatomy"])
        nid = col.find_notes("")[0]
        note = col.get_note(nid)
        expected = {
            "guid": note.guid,
            "fields": list(note.fields),
            "tags": list(note.tags),
            "cards": len(note.card_ids()),
            "image_sha1_input": base64.b64encode(png).decode(),
            "notetype": col.models.get(note.mid)["name"],
        }
        col.export_anki_package(
            out_path=os.path.join(out_dir, f"{name}.apkg"),
            options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
            limit=ExportLimit(),
        )
        col.close()
    with open(os.path.join(out_dir, f"{name}.json"), "w") as f:
        json.dump(expected, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    if sys.argv[2:] == ["shapes"]:
        write(sys.argv[1], "io_shapes", plain_png(400, 300), SHAPES)
    else:
        write(sys.argv[1], "io", PNG, OCCLUSIONS)
