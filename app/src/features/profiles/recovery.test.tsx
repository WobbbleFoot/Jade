import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { APP_NAME } from "../../config/brand";
import { toast } from "../../design/primitives";
import { renderThemed, type ThemedRenderOptions } from "../../design/testing";
import { type AppError, commands, events, type OpenProblem } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { ProfilesApi } from "./api";
import RecoveryScreen from "./RecoveryScreen";
import { formatDate } from "./strings";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const failing = (reason?: string) => {
  const error: AppError = { kind: "Db", message: "x", ...(reason && { details: { reason } }) };
  return () => Promise.resolve({ status: "error" as const, error });
};

const RESTORED = { mediaFiles: 0, rawCopyPath: null, fixedValues: 0, droppedOther: 0 };
const NEWEST = 1_795_000_000;
const problem = (reason: OpenProblem["reason"], backups: number | null = 3): OpenProblem => ({
  profile: "Bio",
  reason,
  folder: "/p/Bio/collection.db",
  backups:
    backups === null
      ? null
      : Array.from({ length: backups }, (_, i) => ({
          path: `/p/Bio/backups/${String(i)}.colpkg`,
          created: NEWEST - i * 86_400,
          sizeBytes: 1000,
        })),
});

function show(
  what: OpenProblem,
  over: Partial<ProfilesApi> = {},
  options: ThemedRenderOptions & { tauri?: boolean } = {},
) {
  const onOpened = vi.fn();
  const reveal = vi.fn(() => Promise.resolve());
  const api = { ...commands, ...over };
  const { tauri = false, ...themed } = options;
  let change: (next: OpenProblem) => void = () => undefined;
  /** As the gate: the health event changes what the screen shows. */
  function Gate() {
    const [now, setNow] = useState(what);
    change = (next) => {
      act(() => {
        setNow(next);
      });
    };
    return (
      <RecoveryScreen problem={now} onOpened={onOpened} api={api} reveal={reveal} tauri={tauri} />
    );
  }
  renderThemed(<Gate />, themed);
  return {
    onOpened,
    reveal,
    change: (next: OpenProblem) => {
      change(next);
    },
  };
}
/** The message. The toasts' live region is an alert too. */
const message = () => {
  const alert = screen.getByRole("heading", { level: 2 }).closest<HTMLElement>("[role=alert]");
  if (!alert) throw new Error("the message is no alert");
  return alert;
};
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("why, and the ways on", () => {
  const [RESTORE, AGAIN, OTHER, FOLDER] = [
    "Restore Backup…",
    "Try Again",
    "Open Another Profile…",
    "Show Folder",
  ];
  it.each([
    [
      "damaged",
      3,
      /“Bio” can’t be opened/,
      /nothing is lost for good/,
      [RESTORE, AGAIN, OTHER, FOLDER],
    ],
    [
      "missing",
      3,
      /“Bio” can’t be opened/,
      /missing or empty. You can go back/,
      [RESTORE, AGAIN, OTHER, FOLDER],
    ],
    ["damaged", 0, /“Bio” can’t be opened/, /hasn’t changed the file/, [OTHER, AGAIN, FOLDER]],
    ["missing", 0, /“Bio” can’t be opened/, /put it back in its folder/, [AGAIN, OTHER, FOLDER]],
    ["inUse", 3, /“Bio” is already open/, /Close it, then try again/, [AGAIN, OTHER, FOLDER]],
    ["newer", 3, new RegExp(`“Bio” needs a newer ${APP_NAME}`), /Update/, [OTHER, FOLDER]],
    ["unreadable", 3, /“Bio” can’t be opened/, /couldn’t read its folder/, [AGAIN, OTHER, FOLDER]],
    // Backups that can't be read may be there all the same: Try Again looks for them again.
    [
      "damaged",
      null,
      /“Bio” can’t be opened/,
      new RegExp(
        `damaged, and the backups folder couldn’t be read. Check that folder, then try again. ${APP_NAME} hasn’t`,
      ),
      [AGAIN, OTHER, FOLDER],
    ],
    [
      "missing",
      null,
      /“Bio” can’t be opened/,
      /empty, and the backups folder couldn’t be read. Check that folder, then try again./,
      [AGAIN, OTHER, FOLDER],
    ],
    ["inUse", null, /“Bio” is already open/, /Close it, then try again/, [AGAIN, OTHER, FOLDER]],
  ] as const)("%s, backups: %s", (reason, backups, title, body, ways) => {
    show(problem(reason, backups));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    const alert = message();
    expect(within(alert).getByRole("heading", { level: 2 })).toHaveTextContent(title);
    expect(alert).toHaveTextContent(body);
    if (backups === null) expect(alert).not.toHaveTextContent(/no backups/);
    const buttons = within(alert).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(ways);
    // One filled button, and the keyboard starts on it.
    expect(buttons.map((b) => b.className.includes("bg-accent "))).toEqual(
      ways.map((_, i) => i === 0),
    );
    expect(buttons[0]).toHaveFocus();
  });

  it("only promises a copy when there is a file to copy", () => {
    show(problem("missing"));
    expect(message()).not.toHaveTextContent(/cop(y|ied)/);
  });

  it("gives a window without a title bar a strip to move it by", () => {
    show(problem("inUse"), {}, { platform: "mac", tauri: true });
    expect(document.querySelector("[data-tauri-drag-region]")).not.toBeNull();
  });
});

describe("Try Again, another profile, the folder", () => {
  // Another reason has other buttons: Try Again becomes the first one.
  it("keeps the keyboard on the screen when it fails for another reason", async () => {
    const { change } = show(problem("damaged"), { profilesOpen: failing("inUse") });
    await press("Try Again");
    change(problem("inUse"));
    expect(message()).toHaveTextContent(/already open/);
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
  });

  it("offers the backups once their folder can be read", async () => {
    const { change } = show(problem("damaged", null), { profilesOpen: failing("damaged") });
    await press("Try Again");
    change(problem("damaged", 2));
    await press("Restore Backup…");
    const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
    expect(within(sheet).getAllByRole("radio")).toHaveLength(2);
  });

  it("says so when it still fails, with focus where it was", async () => {
    const { onOpened } = show(problem("inUse"), { profilesOpen: failing("inUse") });
    await press("Try Again");
    expect(await screen.findByText("It still can’t be opened.")).toHaveRole("status");
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
    expect(onOpened).not.toHaveBeenCalled();
  });

  it("opens the profile once it can be", async () => {
    const profilesOpen = vi.fn(() => ok(null));
    const { onOpened } = show(problem("unreadable"), { profilesOpen });
    await press("Try Again");
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1);
    });
    expect(profilesOpen).toHaveBeenCalledWith("Bio");
  });

  const twoProfiles: Partial<ProfilesApi> = {
    profilesList: () =>
      ok([
        { name: "Bio", lastOpened: NEWEST },
        { name: "Work", lastOpened: null },
      ]),
    profilesCurrent: () => ok(null),
    profilesOpen: () => ok(null),
  };

  // The core refuses both: its files and backups are the way back.
  it("doesn't offer to rename or delete the profile that can't be opened", async () => {
    show(problem("damaged", 0), twoProfiles);
    await press("Open Another Profile…");
    await screen.findByRole("button", { name: "Open Work" });
    for (const name of ["Rename Bio", "Delete Bio"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/Open another profile first\.$/);
    }
    for (const name of ["Rename Work", "Delete Work"])
      expect(screen.getByRole("button", { name })).toBeEnabled();
  });

  it("opens another profile from the profiles list", async () => {
    const { onOpened } = show(problem("newer"), twoProfiles);
    await press("Open Another Profile…");
    await userEvent.click(await screen.findByRole("button", { name: "Open Work" }));
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1);
    });
  });

  it("shows the folder, or says that it can’t", async () => {
    const { reveal } = show(problem("damaged"));
    await press("Show Folder");
    expect(reveal).toHaveBeenCalledWith("/p/Bio/collection.db");
    reveal.mockRejectedValueOnce(new Error("gone"));
    await press("Show Folder");
    expect(await screen.findByText("The folder couldn’t be opened.")).toHaveRole("status");
  });
});

/** Opens the list, picks nothing else, and answers the question with Restore. */
async function restore(): Promise<HTMLElement> {
  await press("Restore Backup…");
  const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
  await userEvent.click(within(sheet).getByRole("button", { name: "Restore…" }));
  const question = await screen.findByRole("alertdialog");
  await userEvent.click(within(question).getByRole("button", { name: "Restore" }));
  return sheet;
}

describe("Restore Backup…", () => {
  it("replaces nothing before the list and the question are answered", async () => {
    const importColpkg = vi.fn(() => ok(RESTORED));
    const { onOpened } = show(problem("damaged"), { importColpkg, jobsNewId: () => ok(77) });
    // Return on the focused primary button only opens the list.
    await userEvent.keyboard("{Enter}");
    const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
    const rows = within(sheet).getAllByRole("radio");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBeChecked();
    await userEvent.click(rows[1] ?? sheet);
    await userEvent.click(within(sheet).getByRole("button", { name: "Restore…" }));
    const question = await screen.findByRole("alertdialog");
    const when = formatDate(NEWEST - 86_400);
    expect(question).toHaveTextContent(`Restore the backup from ${when}?`);
    expect(question).toHaveTextContent(
      `Anything you did in “Bio” after ${when} isn’t in this backup. A copy of the damaged file is kept in the backups folder.`,
    );
    expect(within(question).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(importColpkg).not.toHaveBeenCalled();

    await userEvent.click(within(question).getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1);
    });
    expect(importColpkg).toHaveBeenCalledWith("/p/Bio/backups/1.colpkg", "Bio", 77);
    expect(toast.getVisible().map((t) => t.title)).toEqual(["Backup restored."]);
  });

  it("says what it is doing, and stays until it is done", async () => {
    let done: (() => void) | undefined;
    const importColpkg = () =>
      new Promise<{ status: "ok"; data: typeof RESTORED }>((resolve) => {
        done = () => {
          resolve({ status: "ok", data: RESTORED });
        };
      });
    const { onOpened } = show(problem("damaged"), { importColpkg, jobsNewId: () => ok(77) });
    const sheet = await restore();
    expect(await within(sheet).findByText("Copying the damaged file…")).toBeInTheDocument();
    expect(within(sheet).getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    for (const name of ["Cancel", "Restore…"])
      expect(within(sheet).getByRole("button", { name })).toBeDisabled();
    for (const row of within(sheet).getAllByRole("radio"))
      expect(row).toHaveAttribute("aria-disabled", "true");
    await waitFor(() => {
      expect(done).toBeDefined();
    });
    // Another job's progress is not this one's.
    const progress = { label: "progress.importingNotes", current: 1, total: 2 };
    await act(() => events.progress.emit({ jobId: 5, progress }));
    expect(within(sheet).getByText("Copying the damaged file…")).toBeInTheDocument();
    await act(() => events.progress.emit({ jobId: 77, progress }));
    expect(await within(sheet).findByText("Restoring…")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Restore a backup" })).toBeInTheDocument();
    done?.();
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1);
    });
  });

  it("speaks of no copy when the file is missing or empty", async () => {
    const importColpkg = () => new Promise<never>(() => undefined);
    show(problem("missing"), { importColpkg });
    await press("Restore Backup…");
    const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Restore…" }));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent(/Anything you did in “Bio” after .* isn’t in this backup\./);
    expect(question).not.toHaveTextContent(/copy|damaged/);
    await userEvent.click(within(question).getByRole("button", { name: "Restore" }));
    expect(await within(sheet).findByText("Restoring…")).toBeInTheDocument();
  });

  it.each([
    [
      "noCopy",
      3,
      "The damaged file couldn’t be copied, so nothing was replaced. Free up some disk space, then try again.",
    ],
    [undefined, 3, "This backup couldn’t be restored. Nothing was replaced. Try another one."],
    [undefined, 1, "This backup couldn’t be restored. Nothing was replaced."],
  ])("failure %s with %i backups", async (reason, backups, text) => {
    const { onOpened } = show(problem("damaged", backups), { importColpkg: failing(reason) });
    const sheet = await restore();
    const alert = await within(sheet).findByRole("alert");
    expect(alert.textContent).toBe(text);
    expect(within(sheet).getByRole("button", { name: "Restore…" })).toBeEnabled();
    expect(within(sheet).queryByRole("progressbar")).toBeNull();
    expect(onOpened).not.toHaveBeenCalled();
  });

  // Not the backup's fault, and "nothing was replaced" might be untrue.
  it.each(["inUse", "replacedNotOpened", "notPutBack"])(
    "%s: goes back to the reasons",
    async (reason) => {
      show(problem("damaged"), { importColpkg: failing(reason) });
      await restore();
      expect(await screen.findByText("It still can’t be opened.")).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    },
  );

  // The message corrects the question where the file came back, or went away, after all.
  const COPY = "/p/Bio/backups/unrepaired-2026-11-18.db";
  it.each([
    ["damaged", COPY, undefined],
    ["damaged", null, "There was no damaged file left to copy."],
    ["missing", null, undefined],
    [
      "missing",
      COPY,
      "A normal backup couldn’t be made first, so a copy of the old collection file was kept.",
    ],
  ] as const)("%s, copy %s: the message", async (reason, rawCopyPath, description) => {
    const { reveal } = show(problem(reason), {
      importColpkg: () => ok({ ...RESTORED, rawCopyPath }),
    });
    await restore();
    await waitFor(() => {
      expect(toast.getVisible()).toHaveLength(1);
    });
    const [done] = toast.getVisible();
    expect(done?.title).toBe("Backup restored.");
    expect(done?.description).toBe(description);
    if (reason === "damaged" || rawCopyPath === null) return;
    done?.action?.onAction();
    expect(reveal).toHaveBeenCalledWith(rawCopyPath);
  });

  it("says what was corrected and dropped in the backup, before the rest", async () => {
    show(problem("missing"), {
      importColpkg: () => ok({ ...RESTORED, rawCopyPath: COPY, fixedValues: 3, droppedOther: 1 }),
    });
    await restore();
    await waitFor(() => {
      expect(toast.getVisible()).toHaveLength(1);
    });
    const [done] = toast.getVisible();
    expect(done?.description).toMatch(/^3 invalid values were .* on 1 item .* file was kept\.$/);
    expect(done?.duration).toBe(Infinity);
    expect(done?.action).toBeDefined();
  });

  it("says only what happened and where the copy is when the profile doesn't open", async () => {
    const details = {
      reason: "replacedNotOpened",
      rawCopyPath: COPY,
      fixedValues: 3,
      droppedOther: 1,
    };
    show(problem("damaged"), {
      importColpkg: () =>
        Promise.resolve({ status: "error", error: { kind: "Io", message: "x", details } }),
    });
    await restore();
    await waitFor(() => {
      expect(toast.getVisible()).toHaveLength(1);
    });
    const [failed] = toast.getVisible();
    expect(failed?.title).toBe("“Bio” couldn’t be opened.");
    expect(failed?.description).toMatch(
      /^The backup from [^.]* was restored\. A copy of the damaged file is in the backups folder\.$/,
    );
  });

  it("says that another program changed the file meanwhile", async () => {
    show(problem("missing"), { importColpkg: failing("changedMeanwhile") });
    await restore();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(toast.getVisible().map((t) => t.title)).toEqual([
      "Another program changed “Bio” in the meantime, so nothing was replaced.",
    ]);
  });

  it("goes to the app when the profile opened after all, and says that nothing was replaced", async () => {
    const { onOpened } = show(problem("missing"), { importColpkg: failing("opensAgain") });
    await restore();
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1);
    });
    expect(toast.getVisible().map((t) => t.title)).toEqual([
      "“Bio” can be opened again, so nothing was replaced.",
    ]);
  });

  it("closes when a backup is no longer what helps", async () => {
    const { change } = show(problem("damaged"));
    await press("Restore Backup…");
    await screen.findByRole("dialog", { name: "Restore a backup" });
    change(problem("unreadable"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // And doesn't come back by itself.
    change(problem("damaged"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
