/**
 * The shared loading state (AW-SETTINGS review round 2, Should B): its label is announced once,
 * from the polite live region's visible text (the bar itself has only an aria-label).
 */
import { render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Loading } from "./shared";

describe("Loading", () => {
  it("puts its readable label in the live region, once", async () => {
    const { container } = render(<Loading label="Loading settings…" />);
    const region = container.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    const line = await screen.findByText("Loading settings…");
    expect(region?.contains(line)).toBe(true);
    expect(line.closest('[aria-hidden="true"]')).toBeNull();
    // Heard once: the label's words appear once in the region (the bar carries it as a label).
    expect(region?.textContent.split("Loading settings…")).toHaveLength(2);
  });

  it("sets the line in the new type scale by default", async () => {
    render(<Loading label="Loading…" />);
    expect(await screen.findByText("Loading…")).toHaveClass("text-fine");
  });

  // AW-SETTINGS-b, item 2: NVDA and JAWS announce changes to a live region that already exists, so
  // the region mounts empty and its text arrives after mount; the bar sits outside it.
  it("mounts its status region empty and fills it after mount, with the bar outside it", async () => {
    const first = renderToStaticMarkup(<Loading label="Loading settings…" />);
    const doc = new DOMParser().parseFromString(first, "text/html");
    const status = doc.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent).toBe("");
    render(<Loading label="Loading settings…" />);
    const live = screen.getByRole("status");
    // Mounted empty in the browser too: the text is a change to a region that already exists.
    expect(live).toHaveTextContent("");
    await waitFor(() => {
      expect(live).toHaveTextContent("Loading settings…");
    });
    expect(live.querySelector('[role="progressbar"]')).toBeNull();
  });
});
