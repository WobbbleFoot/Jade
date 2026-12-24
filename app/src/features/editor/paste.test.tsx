/**
 * Settings › Editing › "When pasting" in the field editor: what the user chose (read back from
 * the collection by `AppSettingsProvider`) decides how a paste lands, and Shift does the opposite.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { renderThemed } from "../../design/testing";
import { type AppSettings, AppSettingsContext } from "../settings/AppSettings";
import { DEFAULT_UI_PREFS, type PasteBehavior } from "../settings/model";
import { FieldEditor } from "./FieldEditor";
import { pasteMode } from "./paste";

// jsdom has no layout: ProseMirror's scroll-into-view asks ranges/text nodes for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  for (const proto of [Text.prototype, Element.prototype] as unknown as Element[]) {
    if (typeof (proto as Partial<Element>).getClientRects !== "function") {
      (proto as { getClientRects: unknown }).getClientRects = empty;
    }
  }
});

describe("pasteMode", () => {
  it("keep formatting: the editor's own paste (plain with Shift)", () => {
    expect(pasteMode("keepFormatting", false)).toBe("engine");
    expect(pasteMode("keepFormatting", true)).toBe("engine");
  });
  it("plain text: plain, and formatted with Shift", () => {
    expect(pasteMode("plainText", false)).toBe("plain");
    expect(pasteMode("plainText", true)).toBe("rich");
  });
});

let latest = "";
function Field({ pasteBehavior }: { pasteBehavior: PasteBehavior }) {
  const [html, setHtml] = useState("");
  const settings: AppSettings = {
    ui: { ...DEFAULT_UI_PREFS, pasteBehavior },
    prefs: null,
    lastDeckId: null,
    loaded: true,
  };
  return (
    <AppSettingsContext value={settings}>
      <FieldEditor
        name="Front"
        html={html}
        onChange={(next) => {
          latest = next;
          setHtml(next);
        }}
        focusOnMount
        mediaApi={{
          mediaAddFile: (name) => Promise.resolve({ status: "ok", data: `stored-${name}` }),
        }}
      />
    </AppSettingsContext>
  );
}

const CLIP: Record<string, string> = {
  "text/plain": "bold move",
  "text/html": "<p><b>bold</b> move</p>",
};

async function paste(pasteBehavior: PasteBehavior, shift: boolean) {
  latest = "";
  renderThemed(<Field pasteBehavior={pasteBehavior} />);
  const box = await screen.findByRole("textbox", { name: "Front" });
  if (shift) fireEvent.keyDown(box, { key: "Shift", shiftKey: true });
  fireEvent.paste(box, {
    clipboardData: {
      files: [],
      types: Object.keys(CLIP),
      getData: (type: string) => CLIP[type] ?? "",
    },
  });
  if (shift) fireEvent.keyUp(box, { key: "Shift", shiftKey: false });
  await waitFor(() => {
    expect(latest).toContain("move");
  });
  return latest;
}

describe("When pasting", () => {
  it("Keep basic formatting: bold stays bold", async () => {
    expect(await paste("keepFormatting", false)).toContain("<b>bold</b>");
  });

  it("Keep basic formatting, with Shift: plain text", async () => {
    const html = await paste("keepFormatting", true);
    expect(html).toContain("bold move");
    expect(html).not.toContain("<b>");
  });

  it("Paste as plain text: formatting is dropped", async () => {
    const html = await paste("plainText", false);
    expect(html).toContain("bold move");
    expect(html).not.toContain("<b>");
  });

  it("Paste as plain text, with Shift: formatting is kept", async () => {
    expect(await paste("plainText", true)).toContain("<b>bold</b>");
  });
});

/** A picture file on the clipboard, as an Office app or a browser adds one beside its HTML. */
const picture = () => new File([new Uint8Array([1])], "image.png", { type: "image/png" });

async function pasteWithPicture(clip: Record<string, string>, shift = false) {
  latest = "";
  const behavior = shift ? "plainText" : "keepFormatting";
  renderThemed(<Field pasteBehavior={behavior} />);
  const box = await screen.findByRole("textbox", { name: "Front" });
  fireEvent.paste(box, {
    clipboardData: {
      files: [picture()],
      types: [...Object.keys(clip), "Files"],
      getData: (type: string) => clip[type] ?? "",
    },
  });
  await waitFor(() => {
    expect(latest).not.toBe("");
  });
  return latest;
}

describe("a clipboard with a picture beside the text (EDITOR-PASTE, audit 52)", () => {
  const CELLS = {
    "text/plain": "Paris\tFrance",
    "text/html": "<style>td{}</style><table><tr><td>Paris</td><td>France</td></tr></table>",
  };

  it("spreadsheet cells paste as text, not as a picture", async () => {
    const html = await pasteWithPicture(CELLS);
    expect(html).toContain("<td>Paris</td><td>France</td>");
    expect(html).not.toContain("<img");
  });

  it("and as plain text when the setting says so", async () => {
    const html = await pasteWithPicture(CELLS, true);
    expect(html).toContain("Paris");
    expect(html).not.toMatch(/<img|<td/);
  });

  it("a picture copied from a web page is stored as a file", async () => {
    const html = await pasteWithPicture({
      "text/html": '<meta charset="utf-8"><img src="https://e.example/p.png" alt="A dog">',
    });
    expect(html).toBe('<img src="stored-image.png">');
  });

  it("a picture file with only its name beside it is stored as a file", async () => {
    expect(await pasteWithPicture({ "text/plain": "image.png" })).toBe(
      '<img src="stored-image.png">',
    );
  });
});
