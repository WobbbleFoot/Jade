import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderThemed } from "../../design/testing";
import { PERMISSIONS, type Permission } from "../../plugins/capabilities";
import { pluginHost } from "../../plugins/host";
import type { InstallPlan, PluginInfo, PluginsApi } from "./api";
import { PluginRuntime } from "./PluginRuntime";
import { PluginsSettings } from "./PluginsSettings";
import { PERMISSION_TEXT } from "./strings";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });

function info(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "com.example.hello",
    name: "Hello",
    version: "1.0.0",
    description: "Says hello",
    author: "Ann",
    permissions: ["search:read"],
    highRisk: [],
    enabled: true,
    needsApproval: false,
    running: true,
    ...over,
  };
}

function fakeApi(plugins: PluginInfo[], over: Partial<PluginsApi> = {}): PluginsApi {
  return {
    pickPackage: vi.fn(() => Promise.resolve("/x/hello.athenaplugin")),
    list: vi.fn(() => ok(plugins)),
    inspect: vi.fn(() => ok<InstallPlan>(plan())),
    install: vi.fn(() => ok(info())),
    approve: vi.fn(() => ok(info())),
    setEnabled: vi.fn(() => ok(info())),
    uninstall: vi.fn(() => ok(null)),
    ...over,
  };
}

function plan(over: Partial<InstallPlan> = {}): InstallPlan {
  return {
    id: "com.example.hello",
    name: "Hello",
    version: "1.0.0",
    description: "",
    author: "",
    installedVersion: null,
    permissions: ["search:read", "notes:write"],
    newPermissions: ["search:read", "notes:write"],
    highRisk: ["notes:write"],
    ...over,
  };
}

describe("permission wording", () => {
  it("every permission has a plain-language sentence, none is an API name", () => {
    for (const p of PERMISSIONS) {
      expect(PERMISSION_TEXT[p].length).toBeGreaterThan(10);
      expect(PERMISSION_TEXT[p]).not.toContain(":");
    }
  });
});

describe("PluginsSettings (P14.01b)", () => {
  it("shows the empty state and the loaded list", async () => {
    renderThemed(<PluginsSettings api={fakeApi([])} />);
    expect(await screen.findByText("No plugins installed")).toBeInTheDocument();
  });

  it("shows an error state with retry", async () => {
    const api = fakeApi([], {
      list: vi.fn(() =>
        Promise.resolve({ status: "error" as const, error: { kind: "Io" as const, message: "x" } }),
      ),
    });
    renderThemed(<PluginsSettings api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it("install shows the prompt; nothing is installed until the user allows", async () => {
    const api = fakeApi([]);
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Install from file…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Install Hello?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Change the text of your notes/)).toBeInTheDocument();
    expect(within(dialog).getByText("High risk")).toBeInTheDocument();
    // PLAIN-LANG 32: the raw permission id is only under "Details".
    expect(within(dialog).getByText("notes:write").closest("details")).not.toBeNull();
    expect(api.install).not.toHaveBeenCalled();
    // Cancel installs nothing.
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(api.install).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("allow installs with exactly the permissions shown", async () => {
    const api = fakeApi([]);
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Install from file…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Allow and install" }));
    await waitFor(() => {
      expect(api.install).toHaveBeenCalledWith("/x/hello.athenaplugin", [
        "search:read",
        "notes:write",
      ]);
    });
  });

  it("cancelling the file picker does nothing", async () => {
    const api = fakeApi([], { pickPackage: vi.fn(() => Promise.resolve(null)) });
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Install from file…" }));
    expect(api.inspect).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("an update that adds permissions re-prompts and highlights the new ones", async () => {
    const api = fakeApi([info()], {
      inspect: vi.fn(() =>
        ok(
          plan({
            version: "2.0.0",
            installedVersion: "1.0.0",
            permissions: ["search:read", "cardframe:js"],
            newPermissions: ["cardframe:js"],
            highRisk: ["cardframe:js"],
          }),
        ),
      ),
    });
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Install from file…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Update Hello from 1.0.0 to 2.0.0?")).toBeInTheDocument();
    expect(within(dialog).getByText("New in this version")).toBeInTheDocument();
    expect(within(dialog).getByText("Already allowed")).toBeInTheDocument();
    expect(within(dialog).getByText(/Run its own code next to your cards/)).toBeInTheDocument();
  });

  it("a plugin that needs approval cannot be switched on without the prompt", async () => {
    const needs = info({ needsApproval: true, running: false, enabled: false });
    const api = fakeApi([needs]);
    renderThemed(<PluginsSettings api={api} />);
    expect(await screen.findByText("Needs your approval")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Turn on Hello" }));
    const dialog = await screen.findByRole("dialog");
    expect(api.setEnabled).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Allow" }));
    await waitFor(() => {
      expect(api.approve).toHaveBeenCalledWith("com.example.hello", ["search:read"]);
    });
    await waitFor(() => {
      expect(api.setEnabled).toHaveBeenCalledWith("com.example.hello", true);
    });
  });

  it("toggles off directly and removes only after confirmation", async () => {
    const api = fakeApi([info()]);
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("switch", { name: "Turn on Hello" }));
    await waitFor(() => {
      expect(api.setEnabled).toHaveBeenCalledWith("com.example.hello", false);
    });

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(api.uninstall).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Remove plugin" }));
    await waitFor(() => {
      expect(api.uninstall).toHaveBeenCalledWith("com.example.hello");
    });
  });

  it("an inspect failure leaves everything unchanged", async () => {
    const api = fakeApi([], {
      inspect: vi.fn(() =>
        Promise.resolve({
          status: "error" as const,
          error: { kind: "InvalidInput" as const, message: "bad" },
        }),
      ),
    });
    renderThemed(<PluginsSettings api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Install from file…" }));
    await waitFor(() => {
      expect(api.inspect).toHaveBeenCalled();
    });
    expect(api.install).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("PluginRuntime (P14.01b)", () => {
  it("starts a sandbox only for running plugins, with sandbox=allow-scripts and approved permissions", async () => {
    const api = fakeApi([
      info(),
      info({ id: "off.plugin", name: "Off", running: false, enabled: false }),
      info({ id: "unapproved.plugin", name: "Un", running: false, needsApproval: true }),
    ]);
    const { container } = renderThemed(<PluginRuntime api={api} commandsApi={{} as never} />);
    // Await the mount itself: the list call the runtime made on mount, then the React update it
    // caused (flushed by act). No timeout to race under load.
    await act(async () => {
      await Promise.all(vi.mocked(api.list).mock.results.map((result): unknown => result.value));
    });
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("src")).toContain("com.example.hello");
    expect(pluginHost.getVersion()).toBeGreaterThan(0);
  });

  it("stops the sandbox and removes contributions when the plugin is switched off", async () => {
    let plugins = [info()];
    const api = fakeApi([], { list: vi.fn(() => ok(plugins)) });
    const { container } = renderThemed(<PluginRuntime api={api} commandsApi={{} as never} />);
    await waitFor(() => {
      expect(container.querySelectorAll("iframe")).toHaveLength(1);
    });
    const { notifyPluginsChanged } = await import("./api");
    plugins = [info({ running: false, enabled: false })];
    notifyPluginsChanged();
    await waitFor(() => {
      expect(container.querySelectorAll("iframe")).toHaveLength(0);
    });
    expect(pluginHost.toolbarButtons()).toEqual([]);
  });
});

// Type-level guard: a new Permission must get wording (compile error otherwise).
const _all: Record<Permission, string> = PERMISSION_TEXT;
it("has wording for exactly the permission table", () => {
  expect(Object.keys(_all).sort()).toEqual([...PERMISSIONS].sort());
});
