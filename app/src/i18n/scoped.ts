/** Builds a namespace's `t`: registers its messages and types its keys to that file only. */
import type { Params } from "./format";
import { registerMessages, translate } from "./index";

export function scoped<M extends Readonly<Record<string, string>>>(messages: M) {
  registerMessages(messages);
  return (key: keyof M & string, params?: Params): string => translate(key, params);
}
