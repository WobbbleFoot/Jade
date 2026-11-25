/**
 * Shortcut scopes (P10.08). Every shortcut, menu item and palette entry is a `MenuAction` that
 * goes through the platform command bus; the scope of a handler is the lifetime of the component
 * that registers it:
 *
 *   global    the platform defaults (opening windows), registered at startup
 *   window    the frame (navigation, sidebar, palette), while the window's frame is mounted
 *   reviewer  the Study screen's handlers (answers, flags…), while it is mounted
 *   editor    the editor's handlers, while it is mounted
 *
 * The most recently mounted handler wins and the previous one returns on unmount (the bus keeps
 * a stack per action), so a screen overrides the frame by registering the same action. Bare-key
 * shortcuts never fire in text fields (the bus's editable-target rule).
 *
 *   useActionHandlers({ answerGood: () => answer("good"), showAnswer: reveal });
 */
import { createContext, useContext, useEffect, useRef } from "react";
import type { MenuAction } from "../ipc/bindings";
import { type ActionHandler, type CommandBus, commandBus } from "../platform";

/** The window's bus (tests inject their own). */
export const CommandBusContext = createContext<CommandBus>(commandBus);

export function useCommandBus(): CommandBus {
  return useContext(CommandBusContext);
}

export type ActionHandlers = Partial<Record<MenuAction, ActionHandler>>;

/**
 * Registers `handlers` on the bus while the component is mounted. The set of actions is read on
 * mount (and when the bus changes); the functions themselves may change on every render.
 */
export function useActionHandlers(handlers: ActionHandlers, bus?: CommandBus): void {
  const contextBus = useCommandBus();
  const target = bus ?? contextBus;
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const actions = Object.keys(handlers).sort().join(",");
  useEffect(() => {
    const cleanups = (actions ? (actions.split(",") as MenuAction[]) : []).map((action) =>
      target.register(action, (context) => latest.current[action]?.(context)),
    );
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [target, actions]);
}
