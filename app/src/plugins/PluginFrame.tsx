/**
 * Host side of one plugin sandbox (P14.01, ADR-0006 principles). A hidden
 * `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) loaded from the CSP-protected
 * `athena-plugin` protocol; it has no Tauri access and no network. Messages are accepted only
 * from this frame's window and then handed to a `PluginSession`.
 */
import { useEffect, useRef } from "react";
import { pluginFrameUrl } from "../platform/protocols";
import type { Permission } from "./capabilities";
import { type MethodHandlers, PluginSession } from "./session";

/** Scripts only. Never add `allow-same-origin`: it would give the plugin the app's origin. */
export const PLUGIN_SANDBOX = "allow-scripts";

export interface PluginFrameProps {
  pluginId: string;
  /** Permissions the user approved. */
  permissions: readonly Permission[];
  handlers: MethodHandlers;
  /** Called with the session once it exists (to dispatch hooks) and `null` on teardown. */
  onSession?: (session: PluginSession | null) => void;
  onDisable: (reason: string) => void;
  title: string;
}

export function PluginFrame({
  pluginId,
  permissions,
  handlers,
  onSession,
  onDisable,
  title,
}: PluginFrameProps) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ handlers, onSession, onDisable });
  useEffect(() => {
    latest.current = { handlers, onSession, onDisable };
  });
  const permissionKey = permissions.join(",");

  useEffect(() => {
    const session = new PluginSession({
      pluginId,
      permissions: new Set(permissionKey ? (permissionKey.split(",") as Permission[]) : []),
      // Late-bound so handler identity changes never recreate the sandbox.
      handlers: new Proxy<MethodHandlers>(
        {},
        {
          get: (_t, key: string) => latest.current.handlers[key as keyof MethodHandlers],
        },
      ),
      // An opaque-origin frame can only be addressed with "*"; it is our own iframe element.
      send: (m) => {
        iframe.current?.contentWindow?.postMessage(m, "*");
      },
      onDisable: (reason) => {
        latest.current.onDisable(reason);
      },
    });
    const onMessage = (event: MessageEvent) => {
      const win = iframe.current?.contentWindow;
      if (!win || event.source !== win) return;
      session.receive(event.data);
    };
    window.addEventListener("message", onMessage);
    latest.current.onSession?.(session);
    return () => {
      window.removeEventListener("message", onMessage);
      session.dispose();
      latest.current.onSession?.(null);
    };
  }, [pluginId, permissionKey]);

  return (
    <iframe
      ref={iframe}
      src={pluginFrameUrl(pluginId)}
      sandbox={PLUGIN_SANDBOX}
      title={title}
      aria-hidden="true"
      tabIndex={-1}
      className="hidden"
    />
  );
}
