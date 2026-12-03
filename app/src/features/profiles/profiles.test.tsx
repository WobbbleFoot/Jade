import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type AppError } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type ProfilesApi } from "./api";
import { validateName } from "./logic";
import { ProfilesWindow } from "./ProfilesWindow";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const withApi = (over: Partial<ProfilesApi>): ProfilesApi => ({ ...commands, ...over });
const profiles = [
  { name: "User 1", lastOpened: 1_790_000_000 },
  { name: "Work", lastOpened: null },
];

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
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
    await userEvent.click(await screen.findByRole("button", { name: "Delete profile" }));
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

  it("backs up now", async () => {
    renderThemed(<ProfilesWindow initialTab="backups" />);
    await userEvent.click(await screen.findByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByText("Backup created.")).toBeInTheDocument();
  });

  it("restores only after a destructive confirmation, backing up first", async () => {
    const calls: string[] = [];
    const api = withApi({
      exportBackupNow: () => {
        calls.push("backup");
        return ok<string | null>("/backups/x.colpkg");
      },
      importColpkg: (path: string) => {
        calls.push(`restore:${path}`);
        return ok(0);
      },
    });
    const onRestored = vi.fn();
    renderThemed(<ProfilesWindow api={api} initialTab="backups" onRestored={onRestored} />);
    await userEvent.click(await firstRestore());
    expect(
      await screen.findByText(/backup of the current state is made first/),
    ).toBeInTheDocument();
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Replace my cards" }));
    await waitFor(() => {
      expect(onRestored).toHaveBeenCalled();
    });
    expect(calls).toEqual(["backup", "restore:/backups/backup-2026-11-18.colpkg"]);
  });

  it("does not restore when the safety backup fails", async () => {
    const restore = vi.fn(() => ok(0));
    const api = withApi({ exportBackupNow: fail, importColpkg: restore });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace my cards" }));
    expect(await screen.findByText(/nothing was restored/)).toBeInTheDocument();
    expect(restore).not.toHaveBeenCalled();
  });

  it("reports a failed restore", async () => {
    renderThemed(<ProfilesWindow api={withApi({ importColpkg: fail })} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace my cards" }));
    expect(await screen.findByText(/left as they were/)).toBeInTheDocument();
  });

  it("restores under the id the core issued (T9)", async () => {
    const restore = vi.fn<ProfilesApi["importColpkg"]>(() => ok(0));
    const jobsNewId = vi.fn(() => ok(1_048_900));
    const api = withApi({ importColpkg: restore, jobsNewId });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace my cards" }));
    await waitFor(() => {
      expect(restore).toHaveBeenCalledWith("/backups/backup-2026-11-18.colpkg", 1_048_900);
    });
  });

  it("a failed id request after the safety backup is a failed restore; nothing replaced (T9)", async () => {
    const restore = vi.fn(() => ok(0));
    const backup = vi.fn(() => ok<string | null>("/backups/x.colpkg"));
    const api = withApi({
      exportBackupNow: backup,
      importColpkg: restore,
      jobsNewId: () => Promise.reject(new Error("bridge gone")),
    });
    renderThemed(<ProfilesWindow api={api} initialTab="backups" />);
    await userEvent.click(await firstRestore());
    await userEvent.click(await screen.findByRole("button", { name: "Replace my cards" }));
    expect(await screen.findByText(/left as they were/)).toBeInTheDocument();
    expect(backup).toHaveBeenCalledTimes(1);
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
