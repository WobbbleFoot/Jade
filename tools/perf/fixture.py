"""Fills an empty collection the app made with the data the speed budgets are measured on (PERF-PASS).

    python3 -I fixture.py big    <collection.db> <media folder> <cards>
    python3 -I fixture.py import <collection.db> <media folder> <notes>

`big`: `cards` cards on a little over a quarter as many notes, 500 decks (one of them holds a quarter
of the cards, for the card map), FSRS states, and two and a half reviews a card spread over the last
year. `import`: `notes` notes with one card each and a media file on every tenth, to export as the
package that the import budget is about.

Plain SQL, because 200,000 notes through the app would take an hour. The same `cards` and day give
the same collection.
"""

import datetime
import hashlib
import json
import os
import random
import re
import sqlite3
import struct
import sys
import time
import zlib

DAY = 86_400
DECKS = 500
WORDS = (
    "river window copper garden silent market thunder paper violet anchor harvest lantern bridge "
    "winter orange signal marble forest candle meadow pocket island mirror velvet compass"
).split()


def png(rng, size):
    """A small grey picture, padded with noise to about `size` bytes."""

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    rows = (b"\0" + bytes([rng.randrange(256)]) * 64) * 48
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 64, 48, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"tEXt", b"pad\0" + rng.randbytes(size).hex().encode()[:size])
        + chunk(b"IEND", b"")
    )


def wav():
    """A fifth of a second of silence."""
    data = b"\x80" * 1600
    head = struct.pack("<IHHIIHH", 16, 1, 1, 8000, 8000, 1, 8)
    return b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + head + b"data" + struct.pack("<I", len(data)) + data


def text(rng, words):
    return " ".join(rng.choice(WORDS) for _ in range(words))


def checksum(field):
    plain = re.sub(r"<[^>]*>", "", field)
    return plain, int(hashlib.sha1(plain.encode()).hexdigest()[:8], 16)


def connect(path):
    db = sqlite3.connect(path)
    db.create_collation("unicase", lambda a, b: (a.casefold() > b.casefold()) - (a.casefold() < b.casefold()))
    if db.execute("SELECT count(*) FROM notes").fetchone()[0]:
        sys.exit(f"{path} is not empty")
    return db


def notetype(db, name):
    return db.execute("SELECT id FROM notetypes WHERE name = ?", (name,)).fetchone()[0]


def add_notes(db, rows):
    db.executemany("INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')", rows)


def add_cards(db, rows):
    db.executemany("INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)", rows)


def add_decks(db, now):
    """500 decks: one large one, then parents with nine subdecks each."""
    common, kind = db.execute("SELECT common, kind FROM decks WHERE id = 1").fetchone()
    names = ["Large"]
    parent = 0
    while len(names) < DECKS - 1:  # the default deck is one of the 500
        parent += 1
        names.append(f"Subject {parent:02}")
        names += [f"Subject {parent:02}\x1fChapter {c}" for c in range(1, 10)]
    names = names[: DECKS - 1]
    ids = [now * 1000 - 10_000 + i for i in range(len(names))]
    db.executemany(
        "INSERT INTO decks VALUES (?, ?, ?, -1, ?, ?)",
        [(i, name, now, common, kind) for i, name in zip(ids, names)],
    )
    return ids


def big(db, media, cards, now, rng):
    # The collection is 400 days old, so that a year of reviews lies inside its life.
    crt = db.execute("SELECT crt FROM col").fetchone()[0] - 400 * DAY
    today = 400
    pictures = [f"perf-{i}.png" for i in range(500)]
    for name in pictures:
        with open(os.path.join(media, name), "wb") as f:
            f.write(png(rng, 20_000))
    with open(os.path.join(media, "perf.wav"), "wb") as f:
        f.write(wav())

    large, *others = add_decks(db, now)
    cloze, reversed_ = notetype(db, "Cloze"), notetype(db, "Basic (and reversed card)")
    clozes = cards * 9 // 40  # four cards each: 90 % of the cards
    pairs = (cards - clozes * 4) // 2
    first = (now - 390 * DAY) * 1000
    notes, rows, reviewed = [], [], []
    made = 0
    for n in range(clozes + pairs):
        nid = first + n
        front = f"{text(rng, 6)} {n}"
        if n % 10 == 0:
            front += f' <img src="{pictures[n // 10 % len(pictures)]}">'
        if n % 25 == 0:
            front += " [sound:perf.wav]"
        if n < clozes:
            mid, per = cloze, 4
            front += "".join(f" {{{{c{k}::{rng.choice(WORDS)}}}}} {text(rng, 3)}" for k in range(1, 5))
        else:
            mid, per = reversed_, 2
        plain, csum = checksum(front)
        tags = f" topic::{WORDS[n % len(WORDS)]} " if n % 3 == 0 else ""
        notes.append((nid, f"perf{n}", mid, now, tags, f"{front}\x1f{text(rng, 12)}", plain, csum))
        did = large if made < cards // 4 else others[n % len(others)]
        for ord_ in range(per):
            cid = first + made
            made += 1
            kind = rng.random()
            if kind < 0.10:
                rows.append((cid, nid, did, ord_, now, 0, 0, made, 0, 0, 0, 0, 0, "{}"))
                continue
            reviewed.append(cid)
            s, d = round(rng.uniform(1, 200), 2), round(rng.uniform(1, 10), 2)
            ivl = max(1, round(s))
            if kind < 0.1005:
                state = {"s": s, "d": d, "lrt": now - 600}
                rows.append((cid, nid, did, ord_, now, 1, 1, now + rng.randrange(3600), 0, 0, 1, 0, 1001, json.dumps(state)))
                continue
            # One in thirty is due by today, the rest over the coming year.
            due = today - rng.randrange(5) if rng.random() < 1 / 30 else today + 1 + rng.randrange(365)
            state = {"s": s, "d": d, "lrt": now - rng.randrange(1, 300) * DAY}
            rows.append(
                (cid, nid, did, ord_, now, 2, 2, due, ivl, 2500, rng.randrange(1, 12), rng.randrange(3), 0, json.dumps(state))
            )
    add_notes(db, notes)
    add_cards(db, rows)
    db.executemany("INSERT INTO tags VALUES (?, -1, 0, NULL)", [("topic",), *((f"topic::{w}",) for w in WORDS)])

    answers = cards * 5 // 2
    step = 365 * DAY * 1000 // answers
    start = (now - 365 * DAY) * 1000
    db.executemany(
        "INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, 500, ?, 1)",
        (
            (start + i * step, rng.choice(reviewed), rng.choice((1, 2, 3, 3, 3, 3, 4)), rng.randrange(1, 200), rng.randrange(1, 100), rng.randrange(1500, 20_000))
            for i in range(answers)
        ),
    )
    db.execute("UPDATE col SET crt = ?", (crt,))
    db.execute("UPDATE config SET val = ? WHERE key = 'nextPos'", (str(cards + 1),))
    (config,) = db.execute("SELECT config FROM deck_config WHERE id = 1").fetchone()
    config = json.loads(config)
    config["reviewsPerDay"] = 9999  # the study steps grade more than the usual 200
    db.execute("UPDATE deck_config SET config = ? WHERE id = 1", (json.dumps(config, separators=(",", ":")),))
    assert made == cards, (made, cards)


def package(db, media, notes, now, rng):
    basic = notetype(db, "Basic")
    first = (now - 10 * DAY) * 1000
    rows, cards = [], []
    for n in range(notes):
        front = f"{text(rng, 6)} {n}"
        if n % 10 == 0:
            name = f"import-{n}.png"
            with open(os.path.join(media, name), "wb") as f:
                f.write(png(rng, 15_000))
            front += f' <img src="{name}">'
        plain, csum = checksum(front)
        rows.append((first + n, f"import{n}", basic, now, "", f"{front}\x1f{text(rng, 12)}", plain, csum))
        cards.append((first + n, first + n, 1, 0, now, 0, 0, n + 1, 0, 0, 0, 0, 0, "{}"))
    add_notes(db, rows)
    add_cards(db, cards)


def main():
    kind, path, media, count = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
    # Noon: far from the 4:00 day change.
    now = int(time.mktime(datetime.datetime.combine(datetime.date.today(), datetime.time(12)).timetuple()))
    now = min(now, int(time.time()) - 3600)
    os.makedirs(media, exist_ok=True)
    db = connect(path)
    with db:
        {"big": big, "import": package}[kind](db, media, count, now, random.Random(count))
    totals = {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("notes", "cards", "revlog", "decks")}
    db.close()
    print(json.dumps(totals))


main()
