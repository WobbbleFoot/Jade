import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PLUGIN_SANDBOX, PluginFrame } from "./PluginFrame";
import type { PluginSession } from "./session";

describe("PluginFrame (P14.01)", () => {
  it("sandboxes with scripts only and never allows the app origin", () => {
    const { container } = render(
      <PluginFrame
        pluginId="demo.plugin"
        permissions={[]}
        handlers={{}}
        onDisable={() => {}}
        title="p"
      />,
    );
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(PLUGIN_SANDBOX).not.toMatch(/same-origin|top-navigation|popups|forms|modals/);
    expect(frame?.getAttribute("src")).toMatch(/demo\.plugin\/__frame\.html$/);
  });

  it("only listens to its own frame window", async () => {
    const handler = vi.fn(() => Promise.resolve(1));
    let session: PluginSession | null = null;
    const { container } = render(
      <PluginFrame
        pluginId="demo.plugin"
        permissions={["search:read"]}
        handlers={{ "search.notes": handler }}
        onSession={(s) => {
          session = s;
        }}
        onDisable={() => {}}
        title="p"
      />,
    );
    expect(session).not.toBeNull();
    const msg = { v: 1, type: "call", id: 1, method: "search.notes", params: {} };
    // A message from the host window itself (or any other frame) is not the plugin.
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: msg, source: window }));
    });
    await Promise.resolve();
    expect(handler).not.toHaveBeenCalled();
    const win = container.querySelector("iframe")?.contentWindow;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: msg, source: win ?? null }));
    });
    await Promise.resolve();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
