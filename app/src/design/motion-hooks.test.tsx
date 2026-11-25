/**
 * Motion hooks follow the app's resolved Reduce Motion (OS or in-app toggle), §2.5 / §7.
 */
import { render, screen } from "@testing-library/react";
import { crossfade, spring, useReducedMotion, useSpring } from "./motion";
import { renderThemed } from "./testing";

function Probe() {
  const reduced = useReducedMotion();
  const transition = useSpring("smooth");
  return (
    <output aria-label="motion">
      {String(reduced)} {JSON.stringify(transition)}
    </output>
  );
}

describe("useReducedMotion / useSpring", () => {
  it("returns the spring when motion is allowed", () => {
    renderThemed(<Probe />);
    expect(screen.getByLabelText("motion")).toHaveTextContent(
      `false ${JSON.stringify(spring.smooth)}`,
    );
  });

  it("follows the OS setting through ThemeProvider", () => {
    renderThemed(<Probe />, { system: { reduceMotion: true } });
    expect(screen.getByLabelText("motion")).toHaveTextContent(`true ${JSON.stringify(crossfade)}`);
  });

  it("the in-app toggle wins over the OS", () => {
    renderThemed(<Probe />, {
      system: { reduceMotion: true },
      preferences: { reduceMotion: "off" },
    });
    expect(screen.getByLabelText("motion")).toHaveTextContent("false");
    renderThemed(<Probe />, { preferences: { reduceMotion: "on" } });
    expect(screen.getAllByLabelText("motion")[1]).toHaveTextContent("true");
  });

  it("works without a ThemeProvider (falls back to the OS media query)", () => {
    render(<Probe />);
    expect(screen.getByLabelText("motion")).toHaveTextContent("false");
  });
});
