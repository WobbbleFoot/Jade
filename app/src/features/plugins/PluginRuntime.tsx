import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../../design/primitives";
import { commands } from "../../ipc/bindings";
import { createHandlers, type HandlerApi } from "../../plugins/handlers";
import { pluginHost } from "../../plugins/host";
import { PluginFrame } from "../../plugins/PluginFrame";
import type { PluginSession } from "../../plugins/session";
import {
  defaultApi,
  notifyPluginsChanged,
  onPluginsChanged,
  type PluginInfo,
  type PluginsApi,
} from "./api";
import { STRINGS } from "./strings";

/** One sandboxed plugin: handlers over the real commands, registered with the host. */
function RunningPlugin({
  plugin,
  api,
  commandsApi,
}: {
  plugin: PluginInfo;
  api: PluginsApi;
  commandsApi: HandlerApi;
}) {
  const sessionRef = useRef<PluginSession | null>(null);
  const [holder] = useState<{ sink: ReturnType<typeof pluginHost.register> | null }>(() => ({
    sink: null,
  }));

  const onSession = useCallback(
    (session: PluginSession | null) => {
      if (session) {
        sessionRef.current = session;
        holder.sink = pluginHost.register(plugin.id, plugin.name, session);
      } else {
        pluginHost.unregister(plugin.id, sessionRef.current ?? undefined);
        sessionRef.current = null;
        holder.sink = null;
      }
    },
    [plugin.id, plugin.name, holder],
  );

  const handlers = useMemo(
    () =>
      createHandlers(commandsApi, {
        setToolbarButtons: (i) => holder.sink?.setToolbarButtons(i),
        setDeckMenuItems: (i) => holder.sink?.setDeckMenuItems(i),
        setCardCss: (c) => holder.sink?.setCardCss(c),
        setCardJs: (j) => holder.sink?.setCardJs(j),
      }),
    [commandsApi, holder],
  );

  return (
    <PluginFrame
      pluginId={plugin.id}
      title={plugin.name}
      permissions={plugin.permissions}
      handlers={handlers}
      onSession={onSession}
      onDisable={(reason) => {
        // Crash isolation: a misbehaving plugin is switched off for good (until the user re-enables).
        void api.setEnabled(plugin.id, false).then(() => {
          toast.show({ title: STRINGS.disabledToast(reason), kind: "error" });
          notifyPluginsChanged();
        });
      }}
    />
  );
}

/**
 * Mount once per window that hosts plugin hooks (main window). Starts a sandbox for every plugin
 * that is enabled AND fully approved in this profile, and stops it when that changes.
 */
export function PluginRuntime({
  api = defaultApi,
  commandsApi = commands,
}: {
  api?: PluginsApi;
  commandsApi?: HandlerApi;
}) {
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);

  useEffect(() => {
    let live = true;
    const reload = () => {
      void api.list().then((r) => {
        if (live) setPlugins(r.status === "ok" ? r.data.filter((p) => p.running) : []);
      });
    };
    reload();
    const off = onPluginsChanged(reload);
    return () => {
      live = false;
      off();
    };
  }, [api]);

  return (
    <>
      {plugins.map((p) => (
        // The version is part of the key: an update restarts the sandbox with the new files.
        <RunningPlugin
          key={`${p.id}@${p.version}`}
          plugin={p}
          api={api}
          commandsApi={commandsApi}
        />
      ))}
    </>
  );
}
