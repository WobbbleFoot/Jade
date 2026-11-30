/** Scenario registry (master-owned). Feature owners edit only their own file. */
import { browserScenario } from "./browser";
import { deckScenario } from "./deck";
import { editorScenario } from "./editor";
import { homeScenario } from "./home";
import { importScenario } from "./import";
import { maintenanceScenario } from "./maintenance";
import { notetypesScenario } from "./notetypes";
import { optionsScenario } from "./options";
import { profilesScenario } from "./profiles";
import { settingsScenario } from "./settings";
import { statsScenario } from "./stats";
import { studyScenario } from "./study";
import { studySummaryScenario } from "./study-summary";
import { syncScenario } from "./sync";
import type { Scenario } from "./types";

/** Applied in order on top of the base handlers. */
export const scenarios: readonly Scenario[] = [
  browserScenario,
  deckScenario,
  editorScenario,
  homeScenario,
  importScenario,
  maintenanceScenario,
  notetypesScenario,
  optionsScenario,
  profilesScenario,
  settingsScenario,
  statsScenario,
  studyScenario,
  studySummaryScenario,
  syncScenario,
];
