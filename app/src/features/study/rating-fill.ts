/** Each answer's colour as a fill (§5.3): the session bar's leading end, the answer buttons' dots. */
import type { Rating } from "../../ipc/bindings";

export const RATING_FILL: Readonly<Record<Rating, string>> = {
  again: "bg-again",
  hard: "bg-hard",
  good: "bg-good",
  easy: "bg-easy",
};
