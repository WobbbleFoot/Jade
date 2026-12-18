// Study before the frame probe module is in (DESIGN_SYSTEM §2.5; AW-MOTION-c-m2): the module is
// lazy, so a card change before its import resolves is simply not timed, and the card still fades.
import { act, fireEvent, screen } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

// The import never resolves: the probe is never in for this file.
vi.mock("../../design/frame-probe", () => new Promise(() => undefined));

it("a card switch before the probe module is loaded starts nothing, throws nothing, and still fades", async () => {
  const f = fakeApi(4);
  const session = new StudySession(f.api);
  renderThemed(<Reviewer session={session} deckName="Spanish::Verbs" />);
  await act(() => session.start());
  const active = () => document.querySelector<HTMLElement>('[data-slot-role="active"]');
  const before = active();
  fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  expect(active()).not.toBe(before);
  expect(active()?.className.split(/\s+/)).toEqual(
    expect.arrayContaining(["transition-opacity", "duration-(--motion-dur-card)", "ease-fade"]),
  );
  // The fade ends with no probe to stop.
  const end = new Event("transitionend", { bubbles: true });
  Object.defineProperty(end, "propertyName", { value: "opacity" });
  expect(() => {
    act(() => {
      active()?.dispatchEvent(end);
    });
  }).not.toThrow();
});
