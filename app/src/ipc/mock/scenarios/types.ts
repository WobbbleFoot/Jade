import type { MockCommandHandlers } from "../../bindings";
import type { MockStore } from "../base";

/**
 * A feature's mock overrides: refines base handlers for its screens (e.g. richer data, error
 * cases, slow responses). Receives the shared store so state stays consistent across screens.
 */
export type Scenario = (store: MockStore) => Partial<MockCommandHandlers>;
