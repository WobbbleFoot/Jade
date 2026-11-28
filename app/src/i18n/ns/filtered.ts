/** The `filtered` messages: importing this module registers them (they travel with their importer). */
import { scoped } from "../scoped";
import messages from "../locales/en/filtered.json";

export const t = scoped(messages);
