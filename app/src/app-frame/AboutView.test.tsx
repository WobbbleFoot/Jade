import { render, screen } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { mockCommands } from "../ipc/bindings";
import { AboutView } from "./screens";

afterEach(() => {
  clearMocks();
});

// The former start page (P00.06), now the frame's About view (P10.08).
describe("AboutView", () => {
  it("shows the app info returned by the core", async () => {
    mockCommands({
      appInfo: () => ({
        name: "Athena",
        version: "0.1.0",
        coreVersion: "0.1.0",
        platform: "linux",
      }),
    });
    render(<AboutView />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Athena");
    expect(await screen.findByText("linux")).toBeInTheDocument();
  });

  it("shows an error when the core is unreachable", async () => {
    mockCommands({
      appInfo: () => {
        throw new Error("boom");
      },
    });
    render(<AboutView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
