import { useCallback, useEffect, useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import { toast } from "../../design/primitives/toast-store";
import { Toggle } from "../../design/primitives/Toggle";
import { defaultApi, notifyPluginsChanged, type PluginInfo, type PluginsApi } from "./api";
import { PermissionPrompt, type PromptRequest } from "./PermissionPrompt";
import { STRINGS } from "./strings";

type Load = { state: "loading" } | { state: "error" } | { state: "ok"; plugins: PluginInfo[] };

/**
 * The Plugins tab of Settings (P14.01b): install from file, per-plugin on/off, review
 * permissions, remove. Installing and enabling always go through the permission prompt.
 */
export function PluginsSettings({ api = defaultApi }: { api?: PluginsApi }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const [removing, setRemoving] = useState<PluginInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const r = await api.list();
    setLoad(r.status === "ok" ? { state: "ok", plugins: r.data } : { state: "error" });
  }, [api]);

  useEffect(() => {
    let live = true;
    void api.list().then((r) => {
      if (live) setLoad(r.status === "ok" ? { state: "ok", plugins: r.data } : { state: "error" });
    });
    return () => {
      live = false;
    };
  }, [api]);

  const changed = async () => {
    notifyPluginsChanged();
    await reload();
  };
  const fail = (): void => {
    toast.show({ title: STRINGS.errorTitle, kind: "error" });
  };

  const install = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const path = await api.pickPackage();
      if (!path) return;
      const plan = await api.inspect(path);
      if (plan.status === "error") {
        fail();
        return;
      }
      const p = plan.data;
      setPrompt({
        title:
          p.installedVersion === null
            ? STRINGS.prompt.installTitle(p.name)
            : STRINGS.prompt.updateTitle(p.name, p.installedVersion, p.version),
        permissions: p.permissions,
        newPermissions: p.installedVersion === null ? p.permissions : p.newPermissions,
        confirmLabel: STRINGS.prompt.allow,
        onConfirm: async () => {
          const r = await api.install(path, p.permissions);
          if (r.status === "error") {
            fail();
            return;
          }
          toast.show({ title: STRINGS.installedToast(p.name), kind: "success" });
          await changed();
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (plugin: PluginInfo, on: boolean) => {
    if (on && plugin.needsApproval) {
      review(plugin, true);
      return;
    }
    const r = await api.setEnabled(plugin.id, on);
    if (r.status === "error") fail();
    await changed();
  };

  const review = (plugin: PluginInfo, thenEnable = false) => {
    setPrompt({
      title: STRINGS.prompt.reapproveTitle(plugin.name),
      permissions: plugin.permissions,
      newPermissions: plugin.permissions,
      confirmLabel: STRINGS.prompt.allowOnly,
      onConfirm: async () => {
        let r = await api.approve(plugin.id, plugin.permissions);
        if (r.status === "ok" && thenEnable) r = await api.setEnabled(plugin.id, true);
        if (r.status === "error") fail();
        await changed();
      },
    });
  };

  const remove = async (plugin: PluginInfo) => {
    const r = await api.uninstall(plugin.id);
    if (r.status === "error") {
      fail();
      return;
    }
    toast.show({ title: STRINGS.removedToast(plugin.name), kind: "success" });
    await changed();
  };

  return (
    <section className="flex w-full min-w-0 flex-col gap-4 p-5" aria-labelledby="plugins-title">
      {/* Named for assistive tech only: the Settings tab shows "Plugins" as its title, with the
          introduction behind its ⓘ (AW-SETTINGS). */}
      <h2 id="plugins-title" className="sr-only">
        {STRINGS.title}
      </h2>
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => void install()} disabled={busy}>
          {STRINGS.install}
        </Button>
      </div>

      {load.state === "loading" && <ProgressBar label={STRINGS.loading} value={null} />}
      {load.state === "error" && (
        <div role="alert">
          <EmptyState
            size="inline"
            title={STRINGS.errorTitle}
            description={STRINGS.errorBody}
            action={<Button onClick={() => void reload()}>{STRINGS.retry}</Button>}
          />
        </div>
      )}
      {load.state === "ok" && load.plugins.length === 0 && (
        <EmptyState size="inline" title={STRINGS.emptyTitle} description={STRINGS.emptyBody} />
      )}
      {load.state === "ok" && load.plugins.length > 0 && (
        <ul className="flex flex-col divide-y divide-separator rounded-lg border border-separator">
          {load.plugins.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-headline text-label">{p.name}</span>
                  <span className="text-footnote text-label-2">
                    {STRINGS.versionLabel(p.version)}
                    {p.author ? ` ${STRINGS.byAuthor(p.author)}` : ""}
                  </span>
                </div>
                <Toggle
                  aria-label={STRINGS.enabledLabel(p.name)}
                  checked={p.running}
                  onCheckedChange={(on) => void toggle(p, on)}
                />
              </div>
              {p.description && <p className="text-body text-label-2">{p.description}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {p.needsApproval && <Badge tone="warning">{STRINGS.needsApproval}</Badge>}
                {p.highRisk.length > 0 && <Badge tone="danger">{STRINGS.highRisk}</Badge>}
                <span className="grow" />
                <Button
                  onClick={() => {
                    review(p);
                  }}
                >
                  {STRINGS.review}
                </Button>
                <Button
                  onClick={() => {
                    setRemoving(p);
                  }}
                >
                  {STRINGS.remove}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <PermissionPrompt
        request={prompt}
        onClose={() => {
          setPrompt(null);
        }}
      />
      <Alert
        open={removing !== null}
        onOpenChange={(o) => {
          if (!o) setRemoving(null);
        }}
        destructive
        title={STRINGS.removeTitle(removing?.name ?? "")}
        message={STRINGS.removeBody}
        confirmLabel={STRINGS.removeConfirm}
        cancelLabel={STRINGS.cancel}
        onConfirm={async () => {
          if (removing) await remove(removing);
        }}
      />
    </section>
  );
}
