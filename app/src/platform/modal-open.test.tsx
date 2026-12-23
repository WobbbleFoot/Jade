/** KEYS-GUARD: a sheet on its way out no longer stops keys and menu items; one still open does. */
import { act, render, screen, waitFor } from "@testing-library/react";
import { Alert, Dialog } from "../design/primitives/Dialog";
import { InfoHover } from "../design/primitives/InfoHover";
import { Popover } from "../design/primitives/Popover";
import { createCommandBus, dialogName, modalOpen } from "./bus";

/** Holds every exit animation, as a browser does while one plays (jsdom has none). */
let finish: () => void = () => undefined;
const own = Object.getOwnPropertyDescriptor(Element.prototype, "getAnimations");

beforeEach(() => {
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let done = false;
  void finished.then(() => (done = true));
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value: () => (done ? [] : [{ pending: false, playState: "running", finished }]),
  });
});
afterEach(() => {
  if (own) Object.defineProperty(Element.prototype, "getAnimations", own);
  else Reflect.deleteProperty(Element.prototype, "getAnimations");
});

function Two({ front, back }: { front: boolean; back: boolean }) {
  return (
    <>
      <Dialog open={back} title="Back">
        behind
      </Dialog>
      <Dialog open={front} title="Front">
        before
      </Dialog>
    </>
  );
}

it("a real dialog counts while open, not while its exit animation plays", async () => {
  const bus = createCommandBus();
  const ran = vi.fn();
  bus.register("goToday", ran);
  const { rerender } = render(<Two front back={false} />);
  const front = await screen.findByRole("dialog", { name: "Front" });
  expect(modalOpen()).toBe(true);
  expect(bus.dispatch("goToday", "menu")).toBe(false);

  rerender(<Two front={false} back={false} />);
  // Still in the page, and marked for as long as it is.
  expect(front).toBeInTheDocument();
  expect(front).toHaveAttribute("data-closed");
  expect(modalOpen()).toBe(false);
  expect(bus.dispatch("goToday", "menu")).toBe(true);
  expect(ran).toHaveBeenCalledOnce();
  await new Promise((r) => setTimeout(r, 50));
  expect(front).toBeInTheDocument();
  expect(front).toHaveAttribute("data-closed");

  act(finish);
  await waitFor(() => {
    expect(front).not.toBeInTheDocument();
  });
});

it("a dialog still open behind a closing one counts", async () => {
  const { rerender } = render(<Two front back />);
  const front = await screen.findByText("before");
  await screen.findByText("behind");
  rerender(<Two front={false} back />);
  expect(front.closest('[role="dialog"]')).toHaveAttribute("data-closed");
  expect(modalOpen()).toBe(true);
  rerender(<Two front={false} back={false} />);
  expect(front).toBeInTheDocument();
  expect(modalOpen()).toBe(false);
  act(finish);
});

it.each([
  [
    "an ⓘ bubble",
    <InfoHover key="i" label="About" defaultOpen>
      Why
    </InfoHover>,
  ],
  [
    "a popover",
    <Popover key="p" label="About" defaultOpen trigger={<button type="button">Open</button>}>
      Why
    </Popover>,
  ],
])("%s covers nothing: keys and menu items still work with it open", async (_, open) => {
  const bus = createCommandBus();
  const ran = vi.fn();
  bus.register("commandPalette", ran);
  const { rerender } = render(open);
  // Base UI gives it the same role as a sheet.
  expect(await screen.findByRole("dialog", { name: "About" })).toBeInTheDocument();
  expect(modalOpen()).toBe(false);
  expect(dialogName()).toBe("");
  expect(bus.dispatch("commandPalette", "keyboard")).toBe(true);
  expect(ran).toHaveBeenCalledOnce();
  // In a sheet, the sheet counts.
  rerender(
    <Dialog open title="Sheet">
      {open}
    </Dialog>,
  );
  await screen.findByRole("dialog", { name: "About" });
  expect(modalOpen()).toBe(true);
  expect(dialogName()).toBe("Sheet");
});

it("a closing alert doesn't count either", async () => {
  const alert = (open: boolean) => (
    <Alert
      open={open}
      onOpenChange={() => undefined}
      title="Delete?"
      confirmLabel="Delete"
      cancelLabel="Cancel"
      onConfirm={() => undefined}
    />
  );
  const { rerender } = render(alert(true));
  const popup = await screen.findByRole("alertdialog");
  expect(modalOpen()).toBe(true);
  rerender(alert(false));
  expect(popup).toBeInTheDocument();
  expect(modalOpen()).toBe(false);
  act(finish);
});
