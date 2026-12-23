/** Browse in its own window: the Browser, on the search another window asks for (HOST-WIRE). */
import { useState } from "react";
import { askedSearch, onAskedSearch } from "../../platform";
import { Browser } from "./Browser";

export function BrowseWindow() {
  const [opened] = useState(() => askedSearch() ?? "");
  // The search this window opened on waits in storage until the Browser subscribes, and is on show
  // by then: only that first take is skipped, never a later request for the same search.
  const [searches] = useState(() => (run: (search: string) => void) => {
    let opening = true;
    const off = onAskedSearch((search) => {
      if (!opening || search !== opened) run(search);
    });
    opening = false;
    return off;
  });
  return <Browser initialSearch={opened} searches={searches} />;
}
