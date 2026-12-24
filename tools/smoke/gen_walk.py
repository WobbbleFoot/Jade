"""Writes `walk.apkg`, the deck the real-app walk studies (REAL-APP-WALK), with REAL Anki 26.09.4.

    python3 -I -B tools/smoke/gen_walk.py tools/smoke/walk.apkg [<site-packages holding anki 26.09.4>]
    python3 -I -B tools/smoke/gen_walk.py tools/smoke/typed-font.apkg [<the same>]

One deck, "Walk", five new cards in this order: a picture, a sound, a formula, a cloze and a typed
answer. `typed-font.apkg` has one typed answer whose field has a font of its own. The picture and the sound are made here, so nothing in the package has another author.
"""

import os
import struct
import sys
import tempfile
import wave
import zlib

if len(sys.argv) > 2:
    sys.path.insert(0, os.path.abspath(sys.argv[2]))

from anki.buildinfo import version as anki_version  # noqa: E402
from anki.collection import Collection, DeckIdLimit, ExportAnkiPackageOptions  # noqa: E402

PINNED = "26.09.4"
PICTURE = (48, 32)


def png(width, height):
    """A plain orange rectangle."""

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    rows = (b"\0" + b"\xf5\x7c\x00" * width) * height
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def wav(path):
    """0.6 s of a quiet 440 Hz square wave."""
    rate = 8000
    with wave.open(path, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(1)
        out.setframerate(rate)
        out.writeframes(bytes(140 if (i * 880 // rate) % 2 else 116 for i in range(rate * 6 // 10)))


def main():
    if anki_version != PINNED:
        sys.exit(f"needs anki {PINNED}, found {anki_version}")
    out = os.path.abspath(sys.argv[1])
    with tempfile.TemporaryDirectory() as tmp:
        picture = os.path.join(tmp, "walk-picture.png")
        with open(picture, "wb") as f:
            f.write(png(*PICTURE))
        sound = os.path.join(tmp, "walk-sound.wav")
        wav(sound)
        col = Collection(os.path.join(tmp, "collection.anki2"))
        try:
            for file in (picture, sound):
                assert col.media.add_file(file) == os.path.basename(file)
            deck = col.decks.id("Walk")
            typed_font = os.path.basename(out) == "typed-font.apkg"
            if typed_font:
                typed = col.models.by_name("Basic (type in the answer)")
                typed["flds"][1]["font"] = "DejaVu Sans Mono"
                typed["flds"][1]["size"] = 31
                col.models.update_dict(typed)
            for notetype, fields in (
                (("Basic (type in the answer)", ["Font front", "mono word"]),)
                if typed_font
                else (
                ("Basic", ['Picture front <img src="walk-picture.png">', "Picture back"]),
                ("Basic", ["Sound front [sound:walk-sound.wav]", "Sound back"]),
                ("Basic", [r"Formula front \(x^2\)", "Formula back"]),
                ("Cloze", ["Cloze front {{c1::hidden}} end", ""]),
                ("Basic (type in the answer)", ["Type front", "typed word"]),
                )
            ):
                note = col.new_note(col.models.by_name(notetype))
                note.fields = list(fields)
                col.add_note(note, deck)
            col.export_anki_package(
                out_path=out,
                options=ExportAnkiPackageOptions(
                    with_scheduling=False, with_deck_configs=False, with_media=True, legacy=False
                ),
                limit=DeckIdLimit(deck),
            )
        finally:
            col.close()


main()
