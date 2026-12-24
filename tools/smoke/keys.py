"""Presses real keys and moves a real pointer on the walk's private display (REAL-APP-WALK), through mutter's own
RemoteDesktop interface on the private session bus. session.mjs starts it.

Reads one JSON object per line: {"combo": "ctrl+shift+i"}, {"text": "/a/path"}, {"move": [dx, dy]}
or {"button": true} (the left button down, false: up).
Answers "ok" when ready and after each one, or the error.
"""

import json
import os
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

BUS = "org.gnome.Mutter.RemoteDesktop"
NAMED = {
    "ctrl": 0xFFE3,
    "shift": 0xFFE1,
    "alt": 0xFFE9,
    "Return": 0xFF0D,
    "BackSpace": 0xFF08,
    "Escape": 0xFF1B,
    "Tab": 0xFF09,
    "Delete": 0xFFFF,
    "Down": 0xFF54,
    "Up": 0xFF52,
    "End": 0xFF57,
    "space": 0x20,
    "F4": 0xFFC1,
    "F8": 0xFFC5,
    "Right": 0xFF53,
}


def keysym(name):
    return NAMED[name] if name in NAMED else ord(name)


def main():
    root = os.environ["JADE_WALK_ROOT"]
    address = os.environ["DBUS_SESSION_BUS_ADDRESS"]
    if address != f"unix:path={root}/run/bus":
        sys.exit(f"refusing the bus {address}: it is not the walk's")
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)

    def call(path, interface, method, args=None):
        return bus.call_sync(
            BUS, path, interface, method, args, None, Gio.DBusCallFlags.NONE, 10_000, None
        )

    # mutter takes the name a moment after its display is there.
    for attempt in range(100):
        try:
            (session,) = call("/org/gnome/Mutter/RemoteDesktop", BUS, "CreateSession")
            break
        except GLib.Error:
            if attempt == 99:
                raise
            time.sleep(0.1)
    call(session, f"{BUS}.Session", "Start")

    def key(symbol, down):
        args = GLib.Variant("(ub)", (symbol, down))
        call(session, f"{BUS}.Session", "NotifyKeyboardKeysym", args)
        time.sleep(0.008)

    def press(combo):
        symbols = [keysym(name) for name in combo.split("+")]
        for symbol in symbols:
            key(symbol, True)
        for symbol in reversed(symbols):
            key(symbol, False)

    def move(dx, dy):
        args = GLib.Variant("(dd)", (dx, dy))
        call(session, f"{BUS}.Session", "NotifyPointerMotionRelative", args)
        time.sleep(0.008)

    def button(down):
        args = GLib.Variant("(ib)", (272, down))
        call(session, f"{BUS}.Session", "NotifyPointerButton", args)
        time.sleep(0.05)

    print("ok", flush=True)
    for line in sys.stdin:
        try:
            message = json.loads(line)
            if "combo" in message:
                press(message["combo"])
            elif "move" in message:
                move(*message["move"])
            elif "button" in message:
                button(message["button"])
            else:
                for char in message["text"]:
                    key(ord(char), True)
                    key(ord(char), False)
            print("ok", flush=True)
        except (GLib.Error, KeyError, TypeError, ValueError) as err:
            print(f"error: {err!r}", flush=True)


main()
