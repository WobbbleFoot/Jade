/** Plain-language sentence for every core error kind (CCR-32, PLAIN-LANG 29): what happened plus a next step. */
import type { AppErrorKind } from "../ipc/bindings";
import { t, type MessageKey } from "./index";

const KEYS: Record<AppErrorKind, MessageKey> = {
  NotFound: "error.NotFound",
  InvalidInput: "error.InvalidInput",
  Conflict: "error.Conflict",
  Db: "error.Db",
  Io: "error.Io",
  ImportFailed: "error.ImportFailed",
  TemplateError: "error.TemplateError",
  SearchError: "error.SearchError",
  SyncAuth: "error.SyncAuth",
  SyncConflict: "error.SyncConflict",
  Interrupted: "error.Interrupted",
  NotImplemented: "error.NotImplemented",
  Internal: "error.Internal",
};

export const ERROR_KINDS = Object.keys(KEYS) as AppErrorKind[];

export const errorSentence = (kind: AppErrorKind): string => t(KEYS[kind]);
