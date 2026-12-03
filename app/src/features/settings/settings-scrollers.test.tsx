/**
 * AW-MOTION review r1: Back restores a screen's position only into a scroller of the same name, so
 * each Settings tab's scroller carries its own name (no tab can get another tab's offset).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { installMockIpc } from "../../ipc/mock/install";
import { SettingsWindow } from "./SettingsWindow";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

it("gives every Settings tab's scroller its own name", async () => {
  const user = userEvent.setup();
  renderThemed(<SettingsWindow />);
  await screen.findByRole("switch", { name: "Show sidebar" });
  const names: string[] = [];
  for (const tab of screen.getAllByRole("tab")) {
    await user.click(tab);
    const name = await waitFor(() => {
      const scroller = document.querySelector<HTMLElement>(
        "[role='tabpanel'] [data-screen-scroller]",
      );
      expect(scroller).not.toBeNull();
      return scroller?.dataset["screenScroller"] ?? "";
    });
    names.push(name);
  }
  expect(names.length).toBeGreaterThan(5);
  expect(names.every((name) => name !== "")).toBe(true);
  expect(new Set(names).size).toBe(names.length);
});
