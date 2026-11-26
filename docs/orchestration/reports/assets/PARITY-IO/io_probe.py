"""Probe: what Anki 26.09.4 creates for the stock Image Occlusion notetype and note.
Run: ANKI_TEST_MODE=1 python3 -I io_probe.py
"""
import json
import os
import tempfile

from anki.buildinfo import version
from anki.collection import Collection
from anki import stdmodels

print("anki", version)
d = tempfile.mkdtemp()
col = Collection(os.path.join(d, "c.anki2"))
for name, fn in stdmodels.get_stock_notetypes(col):
    if "Occlusion" in name:
        col.models.add(fn(col))
nt = col.models.by_name("Image Occlusion")
print("kind", nt.get("originalStockKind"), "type", nt["type"], "sortf", nt["sortf"])
for f in nt["flds"]:
    print(json.dumps({k: f.get(k) for k in ("name", "ord", "tag", "preventDeletion", "sticky", "rtl", "font", "size")}))
for t in nt["tmpls"]:
    print("TEMPLATE", t["name"])
    print(t["qfmt"])
    print("--- answer")
    print(t["afmt"])
print("CSS", nt["css"])

# Add an IO note through the backend with a hand-written occlusion string.
img = os.path.join(d, "x.png")
open(img, "wb").write(bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d49444154789c6360000002000001e221bc330000000049454e44ae426082"))
occ = "{{c1::image-occlusion:rect:left=.5:top=-.25:width=.1:height=.2}}<br>{{c2::image-occlusion:polygon:left=.1:top=.1:points=.1,.1 .2,.1 .2,.2}}<br>"
col.add_image_occlusion_note(nt["id"], img, occ, "hdr", "back", [])
nid = col.find_notes("")[0]
note = col.get_note(nid)
for k, v in note.items():
    print("FIELD", k, "=", repr(v))
print("cards", len(note.cards()), "ords", sorted(c.ord for c in note.cards()))
