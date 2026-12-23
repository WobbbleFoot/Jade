/** NOTETYPE-SAFE: the Change Note Type dialog starts from core's name-first mapping, every time. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import { type ChangeNotetypeRequest, commands, type Notetype } from "../../ipc/bindings";
import { changes, type MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import type { BulkApi } from "./bulk";
import { NotetypeDialog } from "./BulkDialogs";

let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

/** Adds a normal note type with these field and card type names to the mock collection. */
function addType(id: number, name: string, fields: string[], templates: string[]): Notetype {
  const base = store.notetypes[0];
  const [field, template] = [base?.fields[0], base?.templates[0]];
  if (!base || !field || !template) throw new Error("no Basic note type in the mock");
  const nt: Notetype = {
    ...base,
    id,
    name,
    fields: fields.map((n, ord) => ({ ...field, ord, name: n })),
    templates: templates.map((n, ord) => ({ ...template, ord, name: n })),
  };
  store.notetypes.push(nt);
  return nt;
}

interface Shown {
  from: Notetype;
  open: boolean;
}
const browse = new EventTarget();
const show = (from: Notetype, open: boolean) => {
  act(() => {
    browse.dispatchEvent(new CustomEvent<Shown>("show", { detail: { from, open } }));
  });
};
/** The dialog as Browse holds it: always mounted, opened again for another selection. */
function Host({
  first,
  onConfirm,
  api = commands,
}: {
  first: Notetype;
  onConfirm: () => void;
  api?: BulkApi;
}) {
  const [now, setNow] = useState<Shown>({ from: first, open: true });
  useEffect(() => {
    const on = (e: Event) => {
      setNow((e as CustomEvent<Shown>).detail);
    };
    browse.addEventListener("show", on);
    return () => {
      browse.removeEventListener("show", on);
    };
  }, []);
  return (
    <NotetypeDialog
      api={api}
      open={now.open}
      onClose={() => undefined}
      busy={false}
      from={now.from}
      onConfirm={onConfirm}
    />
  );
}
/** The schema stamp the mock's mappings are made for. */
const SCHEMA = 1_700_000_000_000;
const confirmButton = () => screen.getByRole("button", { name: "Change Note Type" });
async function pick(name: string) {
  await userEvent.click(await screen.findByRole("combobox", { name: "New note type" }));
  await userEvent.click(await screen.findByRole("option", { name }));
  await waitFor(() => {
    expect(confirmButton()).toBeEnabled();
  });
}

it("lines up fields and card types with the same name", async () => {
  const from = addType(11, "From", ["Front", "Back"], ["Forward", "Reverse"]);
  addType(12, "Swapped", ["Back", "Front"], ["Reverse", "Forward"]);
  const onConfirm = vi.fn();
  renderThemed(<Host first={from} onConfirm={onConfirm} />);
  await pick("Swapped");
  await userEvent.click(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith(12, [1, 0], [1, 0], SCHEMA);
});

it("starts over each time it opens", async () => {
  const one = addType(11, "One", ["Front"], ["Card 1"]);
  const two = addType(12, "Two", ["Front", "Back"], ["Card 1"]);
  addType(13, "Target", ["Front", "Back"], ["Card 1"]);
  const onConfirm = vi.fn();
  renderThemed(<Host first={one} onConfirm={onConfirm} />);
  await pick("Target");
  show(one, false);
  show(two, true);
  // The last target and its mapping are gone, so nothing can be confirmed yet.
  expect(await screen.findByRole("combobox", { name: "New note type" })).not.toHaveTextContent(
    "Target",
  );
  expect(confirmButton()).toBeDisabled();
  await pick("Target");
  await userEvent.click(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith(13, [0, 1], [0], SCHEMA);
});

it("a slow answer for an earlier choice doesn't replace the chosen type's mapping", async () => {
  const from = addType(11, "From", ["Front", "Back"], ["Card 1"]);
  addType(12, "Slow", ["Other"], ["Card 1"]);
  addType(13, "Chosen", ["Back", "Front"], ["Card 1"]);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const api: BulkApi = {
    ...commands,
    notetypesGet: async (id) => {
      if (id === 12) await held;
      return commands.notetypesGet(id);
    },
  };
  const onConfirm = vi.fn();
  renderThemed(<Host first={from} onConfirm={onConfirm} api={api} />);
  await userEvent.click(await screen.findByRole("combobox", { name: "New note type" }));
  await userEvent.click(await screen.findByRole("option", { name: "Slow" }));
  await pick("Chosen");
  await act(async () => {
    release();
    await commands.notetypesGet(12);
  });
  await userEvent.click(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith(13, [1, 0], [0], SCHEMA);
});

it("names the source's fields as they are when the mapping is made", async () => {
  const opened = addType(11, "From", ["Front", "Back"], ["Card 1"]);
  addType(12, "Target", ["Front", "Back"], ["Card 1"]);
  // Another window swapped the source's fields after the dialog got hold of it.
  store.notetypes = store.notetypes.map((n) =>
    n.id === 11 ? { ...n, fields: [...n.fields].reverse().map((f, ord) => ({ ...f, ord })) } : n,
  );
  const onConfirm = vi.fn();
  renderThemed(<Host first={opened} onConfirm={onConfirm} />);
  await pick("Target");
  expect(screen.getByRole("combobox", { name: "Front" })).toHaveTextContent("Front");
  expect(screen.getByRole("combobox", { name: "Back" })).toHaveTextContent("Back");
  await userEvent.click(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith(12, [1, 0], [0], SCHEMA);
});

it("starts over when a note type changed before the mapping was confirmed", async () => {
  addType(12, "Target", ["Front", "Back"], ["Card 1"]);
  /** Core's schema stamp; it refuses a mapping made for another one. */
  let schema = 100;
  const change = vi.fn((request: ChangeNotetypeRequest) =>
    Promise.resolve(
      request.currentSchema === schema
        ? {
            status: "ok" as const,
            data: {
              output: null,
              changes: changes("notes"),
              op: "changeNotetype" as const,
              undoStep: 7,
            },
          }
        : {
            status: "error" as const,
            error: {
              kind: "Conflict" as const,
              message: "RAW",
              details: { code: "notetypeChanged" },
            },
          },
    ),
  );
  const api: BrowserApi = {
    ...commands,
    notetypesChange: change,
    // A new object for each call, as over IPC; the mock hands out the one it stores.
    notetypesGet: async (id) => structuredClone(await commands.notetypesGet(id)),
    notetypesChangeDefaults: async (...args) => {
      const r = await commands.notetypesChangeDefaults(...args);
      return r.status === "ok" ? { ...r, data: { ...r.data, currentSchema: schema } } : r;
    },
  };
  renderThemed(
    <>
      <Browser api={api} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
  const grid = await screen.findByRole("grid", { name: "Cards" });
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2);
  });
  const row = within(grid).getAllByRole("row")[1];
  if (!row) throw new Error("no row");
  await userEvent.click(row);
  await waitFor(() => {
    expect(row).toHaveAttribute("aria-selected", "true");
  });
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: /Change Note Type/ }));
  await screen.findByText(/^From “/);
  await pick("Target");
  schema = 200;
  await userEvent.click(confirmButton());
  expect(
    (await screen.findAllByText(/^A note type changed while this was open/)).length,
  ).toBeGreaterThan(0);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ currentSchema: 100 }));
  // The refused mapping is gone; picking the type again makes one core takes.
  await waitFor(() => {
    expect(confirmButton()).toBeDisabled();
  });
  await pick("Target");
  await userEvent.click(confirmButton());
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "Change Note Type" })).toBeNull();
  });
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ currentSchema: 200 }));
}, 30_000);
