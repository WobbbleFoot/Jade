"""A small window to drag a file from (REAL-APP-WALK), as a file manager would. Prints the pointer's
place inside it, "x y", whenever the pointer moves over it, "refused" when nothing took the file, and "ended".

    python3 -I dragsource.py <file>
"""

import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gio, Gtk  # noqa: E402


def say(text):
    print(text, flush=True)


uri = Gio.File.new_for_path(sys.argv[1]).get_uri()
window = Gtk.Window(title="files", default_width=160, default_height=120)
box = Gtk.EventBox()
box.add_events(Gdk.EventMask.POINTER_MOTION_MASK)
box.connect("motion-notify-event", lambda _w, e: say(f"{e.x:.0f} {e.y:.0f}") and False)
box.drag_source_set(
    Gdk.ModifierType.BUTTON1_MASK,
    [Gtk.TargetEntry.new("text/uri-list", 0, 0)],
    Gdk.DragAction.COPY,
)
box.connect("drag-data-get", lambda _w, _c, data, _i, _t: data.set_uris([uri]))
box.connect("drag-failed", lambda *_: say("refused") and False)
box.connect("drag-end", lambda *_: say("ended"))
window.add(box)
window.show_all()
say("ready")
Gtk.main()
