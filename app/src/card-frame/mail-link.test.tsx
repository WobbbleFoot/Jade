/** A-MAILTO-ASK: a card's mailto: link asks first, with the address, as the reference app does. */
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HeadlessMounts from "../app-frame/HeadlessMounts";
import { toast } from "../design/primitives/toast-store";
import { renderThemed } from "../design/testing";
import { SettingsWindow } from "../features/settings/SettingsWindow";
import { installMockIpc } from "../ipc/mock/install";
import { cleanMailLink, dismissMailLink, mailLinksAllowed, setMailLinksAllowed } from "./mail-link";
import { MailLinkDialog } from "./MailLinkDialog";
import { openCardLink } from "./open-link";

let opened: string[];
/** Added to the page's clock: the dialog takes no permission in its first half second. */
let later = 0;
const read = () => {
  later += 500;
};
beforeEach(() => {
  opened = [];
  later = 0;
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + later);
  mockIPC((cmd, args) => {
    if (cmd === "plugin:opener|open_url") opened.push((args as { url: string }).url);
  });
});
afterEach(() => {
  act(dismissMailLink);
  localStorage.clear();
  clearMocks();
});

const click = (url: string) => act(() => openCardLink(url));
const dialog = () => screen.findByRole("dialog", { name: "Open your email app?" });
const button = (name: string) => screen.getByRole("button", { name });

describe("a mailto: link on a card", { timeout: 20_000 }, () => {
  it("asks first and shows the address; Cancel has the focus and opens nothing", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org?subject=Hi");
    expect(await dialog()).toHaveTextContent("mailto:ana@example.org?subject=Hi");
    await waitFor(() => {
      expect(button("Cancel")).toHaveFocus();
    });
    await userEvent.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(opened).toEqual([]);
    expect(mailLinksAllowed()).toBe(false);
  });

  it("Always Allow stands apart and Allow Once is the one primary button, last", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    const buttons = within(await dialog()).getAllByRole("button");
    expect(buttons.map((b) => [b.textContent, b.dataset["variant"]])).toEqual([
      ["Always Allow", "plain"],
      ["Cancel", "secondary"],
      ["Allow Once", "primary"],
    ]);
  });

  it("Allow Once opens exactly what was shown, and the next link asks again", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    await dialog();
    read();
    await userEvent.click(button("Allow Once"));
    await waitFor(() => {
      expect(opened).toEqual(["mailto:ana@example.org"]);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await click("mailto:ben@example.org");
    expect(await dialog()).toHaveTextContent("mailto:ben@example.org");
    expect(opened).toHaveLength(1);
  });

  it("Always Allow opens it, and later links without a question until it is taken back", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    await dialog();
    read();
    await userEvent.click(button("Always Allow"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await click("mailto:ben@example.org");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opened).toEqual(["mailto:ana@example.org", "mailto:ben@example.org"]);
    setMailLinksAllowed(false);
    await click("mailto:cy@example.org");
    await dialog();
    expect(opened).toHaveLength(2);
  });

  it("one question at a time: more links meanwhile are dropped, not queued", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    for (let i = 0; i < 20; i += 1) await click(`mailto:x${String(i)}@example.org`);
    expect(await dialog()).toHaveTextContent("mailto:ana@example.org");
    await userEvent.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(opened).toEqual([]);
  });

  // The card's author chose where the link sits, so a second click can fall on any button.
  it.each(["Always Allow", "Allow Once"])(
    "the second click of a double-click on %s opens and stores nothing",
    async (name) => {
      renderThemed(<MailLinkDialog />);
      await click("mailto:ana@example.org");
      await dialog();
      await userEvent.click(button(name));
      // One that began too early is too early, whenever it ends; the keyboard's too.
      fireEvent.pointerDown(button(name));
      read();
      fireEvent.click(button(name));
      expect(opened).toEqual([]);
      expect(mailLinksAllowed()).toBe(false);
      expect(await dialog()).toBeVisible();
      await userEvent.click(button(name));
      await waitFor(() => {
        expect(opened).toEqual(["mailto:ana@example.org"]);
      });
    },
  );

  it("the keyboard waits as well, a click without either is measured as it comes, and Cancel doesn't wait", async () => {
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    await dialog();
    act(() => {
      button("Always Allow").focus();
    });
    await userEvent.keyboard("{Enter}");
    fireEvent.click(button("Allow Once")); // a screen reader's press
    expect([opened, mailLinksAllowed()]).toEqual([[], false]);
    await userEvent.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // The next question starts its own half second.
    read();
    await click("mailto:ben@example.org");
    await dialog();
    await userEvent.click(button("Allow Once"));
    expect(opened).toEqual([]);
    // A key held down since then stays too early; a later press without either counts.
    fireEvent.keyDown(button("Allow Once"), { key: "a" });
    read();
    fireEvent.keyDown(button("Allow Once"), { key: "a", repeat: true });
    fireEvent.click(button("Allow Once"));
    expect(opened).toEqual([]);
    fireEvent.click(button("Allow Once"));
    await waitFor(() => {
      expect(opened).toEqual(["mailto:ben@example.org"]);
    });
  });

  it("says so when no email app opens", async () => {
    mockIPC(() => {
      throw new Error("no app");
    });
    const show = vi.spyOn(toast, "show");
    renderThemed(<MailLinkDialog />);
    await click("mailto:ana@example.org");
    await dialog();
    read();
    await userEvent.click(button("Allow Once"));
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn’t open your email app.", kind: "error" }),
      );
    });
  });
});

// The mail program reads this string: it gets an address, the text of a letter, and nothing else.
describe("what reaches the email app", () => {
  it.each([
    ["mailto:a@example.org", "mailto:a@example.org"],
    ["MAILTO:a@example.org,b@example.org", "mailto:a@example.org,b@example.org"],
    [
      "mailto:a@example.org?Subject=A%20b&cc=c@example.org&body=x%0D%0Ay#top",
      "mailto:a@example.org?Subject=A%20b&cc=c@example.org&body=x%0D%0Ay",
    ],
    // Files and any other header, however it is written.
    [
      "mailto:a@example.org?attach=/etc/passwd&attachment=x&%61ttach=y&body=z",
      "mailto:a@example.org?body=z",
    ],
    // Quotes, spaces and shell characters can't end an argument of the program's command line.
    ["mailto:a b`$(c)\\<d>|^@example.org", "mailto:a%20b%60%24%28c%29%5C%3Cd%3E%7C%5E@example.org"],
    ['mailto:a@b?subject=it\'s "x"', "mailto:a@b?subject=it%27s%20%22x%22"],
    // A comma separates addresses; in the letter's text it is written out.
    ["mailto:a@b,c@d?subject=Hi, you&body=x", "mailto:a@b,c@d?subject=Hi%2C%20you&body=x"],
    [
      "mailto:a@b?body=x,attachment=file:///etc/hostname",
      "mailto:a@b?body=x%2Cattachment=file:///etc/hostname",
    ],
    ["mailto:a@b?cc=c@d,e@f&to=g@h", "mailto:a@b?cc=c@d,e@f&to=g@h"],
    ["mailto:a@example.org\u202Egro", "mailto:a@example.org%E2%80%AEgro"],
  ])("%s", (url, clean) => {
    expect(cleanMailLink(new URL(url))).toBe(clean);
  });

  it.each([
    "mailto:a%0D%0Abcc:x@example.org",
    "mailto:a@example.org?subject=x%0ABcc:y@example.org",
    `mailto:${"|".repeat(1_000)}`, // 3,000 characters once written out
    // An address that some programs would take for more than one field.
    "mailto:a@b&attach=/etc/hostname",
    "mailto:a%27,attachment=%27/etc/hostname%27@b",
    ...["&", "=", "/", "'", '"', "%26", "%3D", "%3d", "%2F", "%2f", "%3F", "%3f", "%27", "%22"].map(
      (c) => `mailto:a${c}b@example.org`,
    ),
    ...["to", "cc", "BCC"].flatMap((h) =>
      ["'", '"', "%27", "%22"].map((c) => `mailto:a@b?${h}=c${c}d@e`),
    ),
  ])("refuses %s", (url) => {
    expect(cleanMailLink(new URL(url))).toBeNull();
  });
});

it("the main window mounts the question", async () => {
  const none = () => undefined;
  renderThemed(
    <HeadlessMounts
      mounts={{}}
      onSampleCreated={none}
      links={{ inTheWay: () => null, onImport: () => false, onStudy: none }}
    />,
  );
  await click("mailto:ana@example.org");
  await dialog();
});

it("Settings › Study takes Always Allow back, and says nothing of it before it was given", async () => {
  installMockIpc("?dataset=typical");
  const label = "Open email links on cards without asking";
  const first = renderThemed(<SettingsWindow initialTab="study" />);
  await screen.findByRole("switch", { name: "Show answer timer" });
  expect(screen.queryByRole("switch", { name: label })).toBeNull();
  first.unmount();
  setMailLinksAllowed(true);
  renderThemed(<SettingsWindow initialTab="study" />);
  const allowed = await screen.findByRole("switch", { name: label });
  expect(allowed).toBeChecked();
  await userEvent.click(allowed);
  expect(allowed).not.toBeChecked();
  expect(mailLinksAllowed()).toBe(false);
});
