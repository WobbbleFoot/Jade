import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ErrorDetails } from "./ErrorDetails";
import { ERROR_KINDS, errorSentence } from "./errors";

describe("errorSentence (CCR-32)", () => {
  it("has a plain sentence for every kind", () => {
    expect(ERROR_KINDS).toHaveLength(13);
    for (const kind of ERROR_KINDS) {
      const s = errorSentence(kind);
      expect(s.length).toBeGreaterThan(20);
      expect(s).not.toMatch(/^error\./); // a missing key would echo the key
      expect(s).not.toContain(kind);
    }
  });

  it("keeps the raw message under Details", () => {
    render(<ErrorDetails error={{ kind: "Db", message: "SQLITE_BUSY: database is locked" }} />);
    expect(screen.getByText("SQLITE_BUSY: database is locked")).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });
});
