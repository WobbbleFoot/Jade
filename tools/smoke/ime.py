"""A tiny input method for the walk (REAL-APP-WALK), on the private bus's own ibus-daemon: "k" waits
as preedit text, "ka" turns into the preedit "\u304b", Return commits it. Every other key passes.
"""

import gi

gi.require_version("IBus", "1.0")
from gi.repository import GLib, IBus  # noqa: E402

NAME = "jade-walk"
KA = "\u304b"


class Engine(IBus.Engine):
    __gtype_name__ = "JadeWalkEngine"
    preedit = ""

    def show(self, text):
        self.preedit = text
        shown = IBus.Text.new_from_string(text)
        shown.append_attribute(IBus.AttrType.UNDERLINE, IBus.AttrUnderline.SINGLE, 0, len(text))
        self.update_preedit_text(shown, len(text), bool(text))

    def do_process_key_event(self, keyval, _keycode, state):
        busy = IBus.ModifierType.CONTROL_MASK | IBus.ModifierType.MOD1_MASK
        if state & (IBus.ModifierType.RELEASE_MASK | busy):
            return False
        if keyval == IBus.KEY_k and not self.preedit:
            self.show("k")
        elif keyval == IBus.KEY_a and self.preedit == "k":
            self.show(KA)
        elif keyval == IBus.KEY_Return and self.preedit:
            done = self.preedit
            self.show("")
            self.commit_text(IBus.Text.new_from_string(done))
        else:
            return False
        return True


IBus.init()
loop = GLib.MainLoop()
bus = IBus.Bus()
bus.connect("disconnected", lambda _b: loop.quit())
factory = IBus.Factory.new(bus.get_connection())
factory.add_engine(NAME, Engine)
component = IBus.Component.new(f"org.freedesktop.IBus.{NAME}", "", "", "", "", "", "", "")
component.add_engine(IBus.EngineDesc.new(NAME, NAME, "", "ja", "", "", "", "us"))
assert bus.register_component(component)
bus.request_name(f"org.freedesktop.IBus.{NAME}", 0)


def chosen(_bus, result):
    assert bus.set_global_engine_async_finish(result)
    print("ready", flush=True)


# Not the plain call: the daemon asks this loop for the engine before it answers.
bus.set_global_engine_async(NAME, 10_000, None, chosen)
loop.run()
