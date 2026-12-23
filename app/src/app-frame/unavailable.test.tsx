/** KEYS-GUARD (#24): a native menu item nothing on this screen handles says so. */
import { screen } from "@testing-library/react";
import { ToastViewport } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { announceUnavailable } from "./unavailable";

it("names the menu item, without its ellipsis", async () => {
  renderThemed(<ToastViewport label="Notifications" closeLabel="Close" />);
  announceUnavailable("suspendCard");
  expect(await screen.findAllByText("Suspend Card isn't available here.")).not.toHaveLength(0);
  announceUnavailable("openDeckOptions");
  expect(await screen.findAllByText("Deck Options isn't available here.")).not.toHaveLength(0);
});
