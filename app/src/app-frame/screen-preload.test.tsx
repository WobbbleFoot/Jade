/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Hold, then swap"): every main-window screen can be preloaded,
 * and a preloaded screen renders on its first frame: no loading fallback in between, so the
 * screen change's new snapshot is the screen itself.
 */
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { renderThemed } from "../design/testing";
import { SCREENS } from "./navigation";
import { Screen, preloadScreen } from "./screens";
import { STRINGS } from "./strings";

afterEach(() => {
  clearMocks();
});

describe("preloadScreen", () => {
  it("loads every main-window screen's code", async () => {
    for (const screen of SCREENS) await expect(preloadScreen(screen)).resolves.toBeUndefined();
  });

  it("renders a preloaded screen at once, without the loading fallback", async () => {
    mockIPC(() => new Promise(() => undefined));
    await preloadScreen("notetypes");
    const noop = () => undefined;
    const view = renderThemed(
      <Screen
        screen="notetypes"
        onExit={noop}
        onBrowse={noop}
        onOpenDeck={noop}
        onStudy={noop}
        onOpenStats={noop}
        onOpenCardInfo={noop}
      />,
    );
    expect(view.container.textContent).not.toContain(STRINGS.loading);
    expect(view.container.querySelector("[aria-busy='true']")).toBeNull();
  });
});
