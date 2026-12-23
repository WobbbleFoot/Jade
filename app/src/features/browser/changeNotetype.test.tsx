/** NOTETYPE-SAFE: the Change Note Type dialog starts from core's name-first mapping, every time. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { renderThemed } from "../../design/testing";
import { commands, type Notetype } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import type { BulkApi } from "./bulk";
import { NotetypeDialog } from "./BulkDialogs";

let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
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
  expect(onConfirm).toHaveBeenCalledWith(12, [1, 0], [1, 0]);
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
  expect(onConfirm).toHaveBeenCalledWith(13, [0, 1], [0]);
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
  expect(onConfirm).toHaveBeenCalledWith(13, [1, 0], [0]);
});
