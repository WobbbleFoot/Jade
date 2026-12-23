/** The IPC surface onboarding uses (injectable for tests and the gallery). */
import { commands } from "../../ipc/bindings";

export type OnboardingApi = Pick<
  typeof commands,
  | "configGetJson"
  | "configSetJson"
  | "decksAdd"
  | "decksSetCurrent"
  | "notesNew"
  | "notesAdd"
  | "notetypesGet"
  | "notetypesNames"
>;

export const defaultApi: OnboardingApi = commands;

/** Config key remembering that the welcome flow was finished or dismissed. */
export const ONBOARDING_DONE_KEY = "onboardingDone";
