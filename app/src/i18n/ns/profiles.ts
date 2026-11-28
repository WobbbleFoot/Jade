/** The `profiles` messages: importing this module registers them (they travel with their importer). */
import { scoped } from "../scoped";
import messages from "../locales/en/profiles.json";

export const t = scoped(messages);
