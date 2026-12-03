/**
 * AW-MOTION: the screen change waits (within the hold) for the incoming screen's first data. A
 * screen reports it with `useScreenReady`; any other screen is ready once mounted. A report from
 * another screen (the one leaving) doesn't count.
 */
import { render } from "@testing-library/react";
import { useState } from "react";
import { act } from "react";
import { ScreenReadyScope, expectScreenReady, useScreenReady } from "./ScreenReady";

function Reporting({ ready }: { ready: boolean }) {
  useScreenReady(ready);
  return null;
}

const settled = async (promise: Promise<void>) => {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await act(async () => {
    await Promise.resolve();
  });
  return done;
};

describe("screen readiness", () => {
  it("resolves when the expected screen reports ready, not before", async () => {
    const ready = expectScreenReady("deck:1");
    const view = render(
      <ScreenReadyScope id="deck:1">
        <Reporting ready={false} />
      </ScreenReadyScope>,
    );
    expect(await settled(ready)).toBe(false);
    view.rerender(
      <ScreenReadyScope id="deck:1">
        <Reporting ready />
      </ScreenReadyScope>,
    );
    expect(await settled(ready)).toBe(true);
  });

  it("ignores a report from another screen", async () => {
    const ready = expectScreenReady("deck:2");
    render(
      <ScreenReadyScope id="today:">
        <Reporting ready />
      </ScreenReadyScope>,
    );
    expect(await settled(ready)).toBe(false);
  });

  it("a newer wait for the same screen replaces the older one", async () => {
    const older = expectScreenReady("decks:");
    const newer = expectScreenReady("decks:");
    function Late() {
      const [ready] = useState(true);
      useScreenReady(ready);
      return null;
    }
    render(
      <ScreenReadyScope id="decks:">
        <Late />
      </ScreenReadyScope>,
    );
    expect(await settled(newer)).toBe(true);
    expect(await settled(older)).toBe(true);
  });

  it("reveals bug: a wait that has ended is dropped: a later report doesn't reach it", async () => {
    const wait = new AbortController();
    const ended = expectScreenReady("insights:", wait.signal);
    const live = expectScreenReady("insights:");
    wait.abort();
    render(
      <ScreenReadyScope id="insights:">
        <Reporting ready />
      </ScreenReadyScope>,
    );
    expect(await settled(live)).toBe(true);
    expect(await settled(ended)).toBe(false);
  });
});
