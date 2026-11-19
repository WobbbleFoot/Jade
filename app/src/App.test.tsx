import { render, screen } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import App from "./App";
import { mockCommands } from "./ipc/bindings";

afterEach(() => {
  clearMocks();
});

describe("App", () => {
  it("shows the app info returned by the core", async () => {
    mockCommands({
      appInfo: () => ({
        name: "Athena",
        version: "0.1.0",
        coreVersion: "0.1.0",
        platform: "linux",
      }),
    });
    render(<App />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Athena");
    expect(await screen.findByText("linux")).toBeInTheDocument();
  });

  it("shows an error when the core is unreachable", async () => {
    mockCommands({
      appInfo: () => {
        throw new Error("boom");
      },
    });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
