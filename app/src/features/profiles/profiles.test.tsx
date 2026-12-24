import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type AppError, type OpenProblem } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type ProfilesApi } from "./api";
import { LIST_EVERY_MS } from "./BackupsPanel";
import { validateName } from "./logic";
import { ProfilesWindow } from "./ProfilesWindow";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const withApi = (over: Partial<ProfilesApi>): ProfilesApi => ({ ...commands, ...over });
const RESTORED = { mediaFiles: 0, rawCopyPath: null, fixedValues: 0, droppedOther: 0 };
const profiles = [
  { name: "User 1", lastOpened: 1_790_000_000 },
  { name: "Work", lastOpened: null },
];

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  // One queue for the window: a restore's toast would show in the next test.
  act(() => {
    toast.dismiss();
  });
});

describe("logic", () => {
  it("validates names", () => {
    expect(validateName("  ", [])).toMatch(/Enter a name/);
    expect(validateName("a/b", [])).toMatch(/can’t contain/);
    expect(validateName("work", ["Work"])).toMatch(/already exists/);
    expect(validateName("x".repeat(65), [])).toMatch(/64/);
    expect(validateName(" Fine ", ["Other"])).toBeNull();
  });
});

describe("Profiles", () => {
  const base = {
    profilesList: () => ok(profiles),
    profilesCurrent: () => ok<string | null>("User 1"),
  };

  it("lists profiles, marks the open one and blocks deleting it", async () => {
    renderThemed(<ProfilesWindow api={withApi(base)} />);
    expect(await screen.findByText("Open now")).toBeInTheDocument();
    expect(screen.getByText("Never opened")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete User 1" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Open User 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete Work" })).toBeEnabled();
  });

  it("opens another profile and notifies the shell", async () => {
    const open = vi.fn(() => ok(null));
    const onSwitched = vi.fn();
    renderThemed(
      <ProfilesWindow api={withApi({ ...base, profilesOpen: open })} onSwitched={onSwitched} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Open Work" }));
    await waitFor(() => {
      expect(onSwitched).toHaveBeenCalledWith("Work");
    });
    expect(open).toHaveBeenCalledWith("Work");
  });

  it("shows an error and no notification when switching fails", async () => {
    const onSwitched = vi.fn();
    renderThemed(
      <ProfilesWindow api={withApi({ ...base, profilesOpen: fail })} onSwitched={onSwitched} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Open Work" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be opened");
    expect(onSwitched).not.toHaveBeenCalled();
  });

  // Once another profile is open the recovery screen is gone, and this is the way back.
  describe("a profile that can't be switched to", () => {
    const problem = (reason: OpenProblem["reason"], backups = 2): OpenProblem => ({
      profile: "Work",
      reason,
      folder: "/p/Work/collection.db",
      backups: Array.from({ length: backups }, (_, i) => ({
        path: `/p/Work/backups/${String(i)}.colpkg`,
        created: 1_795_000_000 - i * 86_400,
        sizeBytes: 1000,
      })),
    });
    const broken = (what: OpenProblem, over: Partial<ProfilesApi> = {}) =>
      withApi({
        ...base,
        profilesOpen: () =>
          Promise.resolve({
            status: "error",
            error: { kind: "Db", message: "x", details: { reason: what.reason } },
          }),
        profilesHealth: () => ok({ openProblem: null, switchProblem: what, backupTrouble: null }),
        ...over,
      });
    const tryWork = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Open Work" }));
      return screen.findByRole("alert");
    };

    it("says why, and restores one of its backups into it", async () => {
      const importColpkg = vi.fn(() => ok(RESTORED));
      const onSwitched = vi.fn();
      const api = broken(problem("damaged"), { importColpkg, jobsNewId: () => ok(77) });
      renderThemed(<ProfilesWindow api={api} onSwitched={onSwitched} />);
      const alert = await tryWork();
      expect(alert).toHaveTextContent("“Work” can’t be opened");
      expect(alert).toHaveTextContent(
        "Its collection file is damaged. You can go back to a backup.",
      );
      await userEvent.click(within(alert).getByRole("button", { name: "Restore Backup…" }));
      const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
      await userEvent.click(within(sheet).getByRole("button", { name: "Restore…" }));
      const question = await screen.findByRole("alertdialog");
      expect(question).toHaveTextContent("Anything you did in “Work”");
      expect(importColpkg).not.toHaveBeenCalled();
      await userEvent.click(within(question).getByRole("button", { name: "Restore" }));
      await waitFor(() => {
        expect(onSwitched).toHaveBeenCalledWith("Work");
      });
      expect(importColpkg).toHaveBeenCalledWith("/p/Work/backups/0.colpkg", "Work", 77);
      expect(screen.queryByText("“Work” can’t be opened")).toBeNull();
    });

    const refusing = (details: Record<string, string>) => {
      const error: AppError = { kind: "Conflict", message: "x", details };
      return Promise.resolve({ status: "error" as const, error });
    };
    const restoreWork = async () => {
      const alert = await tryWork();
      await userEvent.click(within(alert).getByRole("button", { name: "Restore Backup…" }));
      const sheet = await screen.findByRole("dialog", { name: "Restore a backup" });
      await userEvent.click(within(sheet).getByRole("button", { name: "Restore…" }));
      const question = await screen.findByRole("alertdialog");
      await userEvent.click(within(question).getByRole("button", { name: "Restore" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    };

    // A second Restore would replace that file, under a question that calls it damaged.
    it.each(["Work", "User 1"])(
      "goes when another program put a good file there meanwhile; %s is open then",
      async (open) => {
        let back = false;
        const onSwitched = vi.fn();
        const api = broken(problem("damaged"), {
          importColpkg: () => {
            back = true;
            return refusing({ reason: "changedMeanwhile" });
          },
          profilesHealth: () =>
            ok({
              openProblem: null,
              switchProblem: back ? null : problem("damaged"),
              backupTrouble: null,
            }),
          profilesCurrent: () => ok<string | null>(back ? open : "User 1"),
        });
        renderThemed(<ProfilesWindow api={api} onSwitched={onSwitched} />);
        await restoreWork();
        await waitFor(() => {
          expect(screen.queryByText("“Work” can’t be opened")).toBeNull();
        });
        const other = open === "Work" ? "User 1" : "Work";
        expect(await screen.findByRole("button", { name: `Open ${other}` })).toBeEnabled();
        expect(screen.queryByRole("button", { name: `Open ${open}` })).toBeNull();
        expect(onSwitched.mock.calls).toEqual(open === "Work" ? [["Work"]] : []);
        expect(screen.queryByText("“Work” still can’t be opened.")).toBeNull();
      },
    );

    const COPY = "/p/Work/backups/unrepaired-2026-11-18.db";
    it.each([
      ["replacedNotOpened", COPY],
      ["replacedNotOpened", null],
      ["inUse", null],
    ] as const)(
      "says that it still doesn't open after a restore (%s, copy %s)",
      async (why, copy) => {
        const reveal = vi.fn(() => Promise.resolve());
        const details = { reason: why, ...(copy && { rawCopyPath: copy }) };
        const api = broken(problem("damaged"), { importColpkg: () => refusing(details) });
        renderThemed(<ProfilesWindow api={api} reveal={reveal} />);
        await restoreWork();
        expect(await screen.findByText("“Work” still can’t be opened.")).toHaveRole("alert");
        expect(screen.getByText("“Work” can’t be opened")).toBeInTheDocument();
        const [told, ...more] = toast.getVisible();
        expect(more).toEqual([]);
        if (why === "inUse") {
          expect(told).toBeUndefined();
          return;
        }
        expect(told?.title).toBe("“Work” couldn’t be opened.");
        expect(told?.duration).toBe(Infinity);
        expect(told?.description).toMatch(
          copy === null
            ? /^The backup from .* was restored\.$/
            : /^The backup from .* was restored\. A copy of the damaged file is in the backups folder\.$/,
        );
        told?.action?.onAction();
        expect(reveal.mock.calls).toEqual(copy === null ? [] : [[copy]]);
        // Another try starts afresh.
        await userEvent.click(screen.getByRole("button", { name: "Restore Backup…" }));
        expect(screen.queryByText("“Work” still can’t be opened.")).toBeNull();
      },
    );

    it("shows its folder when there is no backup, and offers none", async () => {
      const reveal = vi.fn(() => Promise.resolve());
      renderThemed(<ProfilesWindow api={broken(problem("missing", 0))} reveal={reveal} />);
      const alert = await tryWork();
      expect(alert).toHaveTextContent("there are no backups of this profile");
      expect(within(alert).queryByRole("button", { name: "Restore Backup…" })).toBeNull();
      await userEvent.click(within(alert).getByRole("button", { name: "Show Folder" }));
      expect(reveal).toHaveBeenCalledWith("/p/Work/collection.db");
    });

    it.each([
      ["inUse", "“Work” is already open"],
      ["newer", /“Work” needs a newer/],
      ["unreadable", "couldn’t read its folder"],
    ] as const)("%s: names the reason and offers no backup", async (reason, text) => {
      renderThemed(<ProfilesWindow api={broken(problem(reason))} />);
      const alert = await tryWork();
      expect(alert).toHaveTextContent(text);
      expect(within(alert).queryByRole("button", { name: "Restore Backup…" })).toBeNull();
    });

    it("goes when something else is done", async () => {
      renderThemed(<ProfilesWindow api={broken(problem("damaged"))} />);
      await tryWork();
      await userEvent.click(screen.getByRole("button", { name: "New Profile…" }));
      await userEvent.type(await screen.findByRole("textbox", { name: "Profile name" }), "Third");
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => {
        expect(screen.queryByText("“Work” can’t be opened")).toBeNull();
      });
    });
  });

  it("creates a profile, rejecting duplicates", async () => {
    const create = vi.fn(() => ok(null));
    renderThemed(<ProfilesWindow api={withApi({ ...base, profilesCreate: create })} />);
    await userEvent.click(await screen.findByRole("button", { name: "New Profile…" }));
    const field = await screen.findByRole("textbox", { name: "Profile name" });
    await userEvent.type(field, "work");
    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "Study");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith("Study");
    });
  });

  it("says that another program has the profile open when it can't be renamed", async () => {
    const error: AppError = { kind: "Conflict", message: "x", details: { reason: "inUse" } };
    const profilesRename = () => Promise.resolve({ status: "error" as const, error });
    renderThemed(<ProfilesWindow api={withApi({ ...base, profilesRename })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Rename Work" }));
    await userEvent.type(await screen.findByRole("textbox"), "2");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(await screen.findByText(/another program is using “Work”/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("textbox")).toBeNull();
    });
  });

  it("renames a profile", async () => {
    const rename = vi.fn(() => ok(null));
    renderThemed(<ProfilesWindow api={withApi({ ...base, profilesRename: rename })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Rename Work" }));
    const field = await screen.findByRole("textbox", { name: "Profile name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Job");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => {
      expect(rename).toHaveBeenCalledWith("Work", "Job");
    });
  });

  it("deletes only after confirmation", async () => {
    const remove = vi.fn(() => ok(null));
    renderThemed(<ProfilesWindow api={withApi({ ...base, profilesRemove: remove })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete Work" }));
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Delete Profile" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith("Work");
    });
  });

  it("shows the error state with retry", async () => {
    renderThemed(<ProfilesWindow api={withApi({ profilesList: fail, profilesCurrent: fail })} />);
    expect(await screen.findByText(/couldn’t be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    renderThemed(
      <ProfilesWindow
        api={withApi({ profilesList: () => ok([]), profilesCurrent: () => ok(null) })}
      />,
    );
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
  });
});

async function firstRestore(): Promise<HTMLElement> {
  const all = await screen.findAllByRole("button", { name: /^Restore backup from/ });
  const first = all[0];
  if (!first) throw new Error("no backups listed");
  return first;
}

describe("Backups", () => {
  it("lists backups with sizes and reveals the folder", async () => {
    const reveal = vi.fn(() => Promise.resolve());
    renderThemed(<ProfilesWindow initialTab="backups" reveal={reveal} />);
    expect(await screen.findAllByText("1.5 MB")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Show Backups Folder" }));
    expect(reveal).toHaveBeenCalledWith("/backups/backup-2026-11-18.colpkg");
  });

  it("names each Show in Folder by its visible text and describes it by the row's date (axe label-content-name-mismatch)", async () => {
    renderThemed(<ProfilesWindow initialTab="backups" reveal={() => Promise.resolve()} />);
    await screen.findAllByText("1.5 MB");
    const shows = screen.getAllByRole("button", { name: "Show in Folder" });
    expect(shows).toHaveLength(2);
    const row = screen.getByTitle("/backups/backup-2026-11-18.colpkg");
    expect(shows.some((b) => b.getAttribute("aria-describedby") === row.id)).toBe(true);
    for (const b of shows) expect(b).toHaveAccessibleDescription(/\S/);
  });

  it("backs up now", async () => {
    renderThemed(<ProfilesWindow initialTab="backups" />);
    await userEvent.click(await screen.findByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByText("Backup created.")).toBeInTheDocument();
  });

  // The safety backup is the command's (`replace_collection`, tested in commands/import.rs): one
  // asked for here as well only gives a running backup time to thin the picked file away.
  it("restores only after a destructive confirmation, and leaves the safety copy to the core", async () => {
    const calls: string[] = [];
    const api = withApi({
      exportBackupNow: () => {
        calls.push("backup");
        return ok<string | null>("/backups/x.colpkg");
      },
      importColpkg: (path, profile) => {
        calls.push(`restore:${path} into ${profile}`);
        return ok(RESTORED);
      },
    });
    const onRestored = vi.fn();
    renderThemed(<ProfilesWindow api={api} initialTab="backups" onRestored={onRestored} />);
    await userEvent.click(await firstRestore());
    expect(
      await screen.findByText(/^Everything in “User 1” is replaced .* made first/),
    ).toBeInTheDocument();
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Replace My Cards" }));
    await waitFor(() => {
      expect(onRestored).toHaveBeenCalled();
    });
    expect(calls).toEqual(["restore:/backups/backup-2026-11-18.colpkg into User 1"]);
  });

  it("says that nothing was restored when no safety copy could be made", async () => {
    const error: AppError = { kind: "Io", message: "x", details: { reason: "noCopy" } };
    const onRestored = vi.fn();
    const api = withApi({ importColpkg: () => Promise.resolve({ status: "error", error }) });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" onRestored={onRestored} />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByText(/nothing was restored/)).toBeInTheDocument();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it("says where the copy of a collection is that could not be backed up", async () => {
    const reveal = vi.fn(() => Promise.resolve());
    const rawCopyPath = "/backups/unrepaired-2026-11-18.db";
    const api = withApi({ importColpkg: () => ok({ ...RESTORED, rawCopyPath }) });
    renderThemed(
      <>
        <ProfilesWindow api={api} reveal={reveal} initialTab="backups" />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    const toasts = screen.getByRole("region", { name: "Notifications" });
    expect(await within(toasts).findByText("Backup restored.")).toBeInTheDocument();
    expect(
      within(toasts).getByText(
        /^“User 1” is now as it was on .* a copy of the old collection file/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(toasts).getByRole("button", { name: "Show in Folder" }));
    expect(reveal).toHaveBeenCalledWith(rawCopyPath);
  });

  it("says what was corrected and dropped in the backup, and keeps saying it", async () => {
    const restored = { ...RESTORED, fixedValues: 3, droppedOther: 1 };
    const api = withApi({ importColpkg: () => ok(restored) });
    renderThemed(
      <>
        <ProfilesWindow api={api} initialTab="backups" />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    const toasts = screen.getByRole("region", { name: "Notifications" });
    expect(
      await within(toasts).findByText(
        /^“User 1” is now as it was on .* 3 invalid values were corrected .* on 1 item/,
      ),
    ).toBeInTheDocument();
    expect(toast.getVisible()[0]?.duration).toBe(Infinity);
  });

  // The old cards are gone from the profile then: "left as they were" would be false.
  it("says so when the restored profile doesn't open, and where the copy is", async () => {
    const reveal = vi.fn(() => Promise.resolve());
    const onRestored = vi.fn();
    const rawCopyPath = "/backups/unrepaired-2026-11-18.db";
    const error: AppError = {
      kind: "Io",
      message: "x",
      details: { reason: "replacedNotOpened", rawCopyPath, fixedValues: 3, droppedOther: 1 },
    };
    const api = withApi({ importColpkg: () => Promise.resolve({ status: "error", error }) });
    renderThemed(
      <>
        <ProfilesWindow api={api} reveal={reveal} initialTab="backups" onRestored={onRestored} />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    const toasts = screen.getByRole("region", { name: "Notifications" });
    expect(await within(toasts).findByText("“User 1” couldn’t be opened.")).toBeInTheDocument();
    // Not what was corrected in its data: the user can't see those cards.
    expect(
      within(toasts).getByText(/^The backup from [^.]* was restored\. A normal backup [^.]*\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/left as they were/)).toBeNull();
    expect(onRestored).toHaveBeenCalled();
    await userEvent.click(within(toasts).getByRole("button", { name: "Show in Folder" }));
    expect(reveal).toHaveBeenCalledWith(rawCopyPath);
  });

  it.each([
    ["inUse", /another program is using “User 1”/],
    [
      "changedMeanwhile",
      "Another program changed “User 1” in the meantime, so nothing was replaced.",
    ],
  ])("blames the other program, not the backup: %s", async (reason, text) => {
    const error: AppError = { kind: "Db", message: "busy", details: { reason } };
    const api = withApi({ importColpkg: () => Promise.resolve({ status: "error", error }) });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("says that nothing was restored when another profile is open by now", async () => {
    const error: AppError = {
      kind: "Conflict",
      message: "x",
      details: { reason: "otherProfile", profile: "User 1" },
    };
    const api = withApi({ importColpkg: () => Promise.resolve({ status: "error", error }) });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByText(/^Another profile is open now/)).toBeInTheDocument();
  });

  it("reports a failed restore", async () => {
    const exportListBackups = vi.fn(commands.exportListBackups);
    const api = withApi({ importColpkg: fail, exportListBackups });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    exportListBackups.mockClear();
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByText(/left as they were/)).toBeInTheDocument();
    // The backup may be the one that is gone.
    expect(exportListBackups).toHaveBeenCalledTimes(1);
  });

  it("says that a backup is gone, and takes it off the list (GAP-SCREENS G4)", async () => {
    const listed = await commands.exportListBackups();
    if (listed.status !== "ok") throw new Error("mock");
    let left = listed.data;
    const api = withApi({ importColpkg: fail, exportListBackups: () => ok(left) });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    // An automatic backup thins it away before the answer.
    left = left.filter((b) => b.path !== "/backups/backup-2026-11-18.colpkg");
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This backup no longer exists, so nothing was restored. Choose another one.",
    );
    expect(screen.queryByTitle("/backups/backup-2026-11-18.colpkg")).toBeNull();
  });

  it("shows an automatic backup made while the list is open (GAP-SCREENS G4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const listed = await commands.exportListBackups();
      if (listed.status !== "ok") throw new Error("mock");
      let now = listed.data;
      const api = withApi({ exportListBackups: () => ok(now) });
      renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
      const row = await screen.findByTitle("/backups/backup-2026-11-18.colpkg");
      // It made a new one and thinned the other old one.
      now = [
        { path: "/backups/automatic.colpkg", created: 1_800_000_000, sizeBytes: 10 },
        ...now.filter((b) => b.path === "/backups/backup-2026-11-18.colpkg"),
      ];
      await act(() => vi.advanceTimersByTimeAsync(LIST_EVERY_MS));
      expect(screen.getByTitle("/backups/automatic.colpkg")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Show in Folder" })).toHaveLength(2);
      // Quietly: the row that stayed is the same element, so focus on it stays too.
      expect(screen.getByTitle("/backups/backup-2026-11-18.colpkg")).toBe(row);
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores under the id the core issued (T9)", async () => {
    const restore = vi.fn<ProfilesApi["importColpkg"]>(() => ok(RESTORED));
    const jobsNewId = vi.fn(() => ok(1_048_900));
    const api = withApi({ importColpkg: restore, jobsNewId });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    await waitFor(() => {
      expect(restore).toHaveBeenCalledWith(
        "/backups/backup-2026-11-18.colpkg",
        "User 1",
        1_048_900,
      );
    });
  });

  it("a failed id request is a failed restore; nothing replaced (T9)", async () => {
    const restore = vi.fn(() => ok(RESTORED));
    const api = withApi({
      importColpkg: restore,
      jobsNewId: () => Promise.reject(new Error("bridge gone")),
    });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace My Cards" }));
    expect(await screen.findByText(/left as they were/)).toBeInTheDocument();
    expect(restore).not.toHaveBeenCalled();
  });

  it("shows the empty state", async () => {
    renderThemed(
      <ProfilesWindow api={withApi({ exportListBackups: () => ok([]) })} initialTab="backups" />,
    );
    expect(await screen.findByText("No backups yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show Backups Folder" })).toBeDisabled();
  });
});

// AW-WORK-e4: the profiles sheet in the grouped form (§5.11, §3). Structure, not pixels.
const OLD_TYPE =
  /\b(text-body|text-callout|text-footnote|text-headline|text-subheadline|text-title-\d|text-large-title|shadow-raised)\b/;

function oldTokens(root: ParentNode = document.body): string[] {
  return [...root.querySelectorAll<HTMLElement>("[class]")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));
}

function tilesAbove(el: Element): number {
  let n = 0;
  for (let at: Element | null = el; at; at = at.parentElement)
    if (at.hasAttribute("data-tile")) n++;
  return n;
}

describe("grouped form (AW-WORK-e4)", () => {
  const base = {
    profilesList: () => ok(profiles),
    profilesCurrent: () => ok<string | null>("User 1"),
  };

  it("profiles: the list is one FormSection tile with reading rows and no old type", async () => {
    renderThemed(<ProfilesWindow api={withApi(base)} />);
    const group = await screen.findByRole("group", { name: "Profiles" });
    const list = screen.getByRole("list", { name: "Profiles" });
    expect(group).toContainElement(list);
    const name = screen.getByTitle("Work");
    expect(name).toHaveClass("text-reading");
    expect(tilesAbove(name)).toBe(1);
    expect(screen.getByText("Never opened")).toHaveClass("text-fine");
    expect(oldTokens()).toEqual([]);
  });

  it("profiles: no primary in the panel; the name sheet has one; delete is a destructive pill", async () => {
    renderThemed(<ProfilesWindow api={withApi(base)} />);
    await screen.findByRole("group", { name: "Profiles" });
    expect(document.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "New Profile…" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Profile name" }), "a/b");
    const sheet = screen.getByRole("dialog");
    expect(sheet.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    expect(oldTokens()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete Work" }));
    const alert = await screen.findByRole("alertdialog");
    expect(alert.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    expect(alert.querySelectorAll('[data-variant="destructive"]')).toHaveLength(1);
  });

  it("profiles: the error notice is ui", async () => {
    renderThemed(<ProfilesWindow api={withApi({ ...base, profilesOpen: fail })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Work" }));
    expect(await screen.findByRole("alert")).toHaveClass("text-ui");
    expect(oldTokens()).toEqual([]);
  });

  it("backups: the list is one FormSection tile with reading rows, ui sizes and no old type", async () => {
    renderThemed(<ProfilesWindow initialTab="backups" reveal={() => Promise.resolve()} />);
    const sizes = await screen.findAllByText("1.5 MB");
    const group = screen.getByRole("group", { name: "Backups" });
    expect(group).toContainElement(screen.getByRole("list", { name: "Backups" }));
    const row = screen.getByTitle("/backups/backup-2026-11-18.colpkg");
    expect(row).toHaveClass("text-reading");
    expect(tilesAbove(row)).toBe(1);
    expect(sizes[0]).toHaveClass("text-ui");
    expect(document.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByRole("status")).toHaveClass("text-ui");
    expect(oldTokens()).toEqual([]);
  });

  it("backups: restore confirm is a destructive pill with no primary", async () => {
    renderThemed(<ProfilesWindow initialTab="backups" />);
    await userEvent.click(await firstRestore());
    const alert = await screen.findByRole("alertdialog");
    expect(alert.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    expect(alert.querySelectorAll('[data-variant="destructive"]')).toHaveLength(1);
  });
});
