#!/usr/bin/env python3
"""Writes an .ico or .icns with the pictures up to 32 px from one file and the rest from another.

    small_sizes.py ico|icns <large file> <small file> <output>

Both files come from `tauri icon`, so they hold the same sizes; only whole pictures are exchanged.
"""

import struct
import sys
from pathlib import Path

# 16 and 32 px: 24-bit colour and its mask, and the 32 px picture used for 16 pt on Retina screens.
SMALL_ICNS = {b"is32", b"s8mk", b"il32", b"l8mk", b"ic11"}


def ico_pictures(data: bytes) -> list[tuple[bytes, bytes]]:
    """(directory entry without size and offset, picture) for each picture."""
    count = struct.unpack_from("<H", data, 4)[0]
    pictures = []
    for i in range(count):
        entry = data[6 + 16 * i : 22 + 16 * i]
        size, offset = struct.unpack_from("<II", entry, 8)
        pictures.append((entry[:8], data[offset : offset + size]))
    return pictures


def join_ico(large: bytes, small: bytes) -> bytes:
    simple = {entry[0]: picture for entry, picture in ico_pictures(small)}
    pictures = [
        # A width of 0 means 256.
        (entry, simple[entry[0]] if 0 < entry[0] <= 32 else picture)
        for entry, picture in ico_pictures(large)
    ]
    offset = 6 + 16 * len(pictures)
    directory, body = b"", b""
    for entry, picture in pictures:
        directory += entry + struct.pack("<II", len(picture), offset + len(body))
        body += picture
    return large[:4] + struct.pack("<H", len(pictures)) + directory + body


def icns_pictures(data: bytes) -> dict[bytes, bytes]:
    """The pictures by type, each with its header."""
    pictures, at = {}, 8
    while at < len(data):
        length = struct.unpack_from(">I", data, at + 4)[0]
        pictures[data[at : at + 4]] = data[at : at + length]
        at += length
    return pictures


def join_icns(large: bytes, small: bytes) -> bytes:
    simple = icns_pictures(small)
    body = b"".join(
        simple[kind] if kind in SMALL_ICNS else picture
        for kind, picture in sorted(icns_pictures(large).items())
    )
    return b"icns" + struct.pack(">I", 8 + len(body)) + body


if __name__ == "__main__":
    kind, large_file, small_file, output = sys.argv[1:]
    join = {"ico": join_ico, "icns": join_icns}[kind]
    Path(output).write_bytes(join(Path(large_file).read_bytes(), Path(small_file).read_bytes()))
