/**
 * A-RTL-CHARTS (I18N-LANGS a4 review round 2, finding 5): the time-axis chart call sites that live
 * outside `design/` must opt in to the mirror. Card Info's review history runs oldest to newest by
 * review date, so in a right-to-left document it reads right to left like every other time chart.
 * (The chart call sites inside Statistics and Insights are covered by their own screens' tests and
 * the Playwright specs; this one is the call site that had been missed.)
 */
import { screen } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CardInfo } from "../../features/card-info/CardInfo";
import { installMockIpc } from "../../ipc/mock/install";
import { renderThemed } from "../testing";

const REVIEW_CARD = 1_790_000_001_001;

beforeEach(() => {
  const store = installMockIpc("?dataset=typical");
  const card = store.cards.find((c) => c.id === REVIEW_CARD);
  if (card) card.reps = 10;
});
afterEach(() => {
  clearMocks();
  document.documentElement.removeAttribute("dir");
});

/** The review-history chart's svg. */
async function reviewHistory() {
  const heading = await screen.findByRole("heading", { name: "Time between reviews" });
  const figure = heading.closest("figure");
  const svg = figure?.querySelector("svg");
  if (!svg) throw new Error("no review history chart");
  return svg;
}

describe("Card Info's review history (finding 5)", () => {
  it("mirrors in a right-to-left document: the svg reads right to left", async () => {
    document.documentElement.dir = "rtl";
    renderThemed(<CardInfo cardId={REVIEW_CARD} locale="en" />);
    expect((await reviewHistory()).style.direction).toBe("rtl");
  });

  it("is unchanged in a left-to-right document (control)", async () => {
    document.documentElement.dir = "ltr";
    renderThemed(<CardInfo cardId={REVIEW_CARD} locale="en" />);
    expect((await reviewHistory()).style.direction).toBe("ltr");
  });
});
