import { QueryClient } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { APP_NAME } from "../config/brand";
import { renderThemed } from "../design/testing";
import { type LegalInfo, mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import { IpcQueryProvider } from "../ipc/queries";
import { AboutView, AboutWindow } from "./AboutWindow";

const LEGAL: LegalInfo = {
  licenseSpdx: "AGPL-3.0-or-later",
  sourceOffer: `${APP_NAME} is free software. Its source is available.`,
  sourceUrl: "https://example.invalid/source",
  copyright: `Copyright © 2026 The ${APP_NAME} contributors`,
  compatibilityNote: "Imports Anki .apkg files.",
  credits: [
    { name: "FSRS", detail: "Scheduling", license: "MIT", url: "https://example.invalid/f" },
  ],
  thirdPartyNotices: "# Notices\n\n" + "A very long licence line without breaks. ".repeat(400),
};

afterEach(() => {
  clearMocks();
});

function renderWindow(over: Record<string, () => unknown> = {}) {
  const { handlers } = buildMockHandlers();
  mockCommands({ ...handlers, ...over });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderThemed(
    <IpcQueryProvider client={client}>
      <AboutWindow />
    </IpcQueryProvider>,
  );
}

describe("About window (A-Q8, A-P16.01)", () => {
  it("shows the legal data from the backend", async () => {
    renderWindow({ appLegal: () => LEGAL });
    expect(await screen.findByRole("heading", { level: 1, name: APP_NAME })).toBeInTheDocument();
    expect(screen.getByText("Version 0.1.0")).toBeInTheDocument();
    expect(screen.getByText("AGPL-3.0-or-later")).toBeInTheDocument();
    expect(screen.getByText(`Copyright © 2026 The ${APP_NAME} contributors`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://example.invalid/source" })).toHaveAttribute(
      "href",
      "https://example.invalid/source",
    );
    expect(screen.getByRole("link", { name: "FSRS" })).toBeInTheDocument();
  });

  it("shows a loading state, then an error with retry", async () => {
    let fail = true;
    renderWindow({
      appLegal: () => {
        if (fail) throw new Error("boom");
        return LEGAL;
      },
    });
    expect(screen.getByText(/Loading information/)).toBeInTheDocument();
    expect(await screen.findByText(/couldn.t be loaded/)).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.getByText("AGPL-3.0-or-later")).toBeInTheDocument();
    });
  });

  it("puts long notices in a focusable, labelled, scrollable region", () => {
    renderThemed(<AboutView info={{ version: "1.2.3" }} legal={LEGAL} />);
    const region = screen.getByRole("region", { name: "Third-party notices" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("overflow-auto");
    expect(region.textContent.length).toBeGreaterThan(10000);
  });

  it("handles empty notices and no credits", () => {
    renderThemed(
      <AboutView
        info={{ version: "1" }}
        legal={{ ...LEGAL, thirdPartyNotices: " ", credits: [] }}
      />,
    );
    expect(screen.getByText("There are no third-party notices.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Credits" })).not.toBeInTheDocument();
  });
});
