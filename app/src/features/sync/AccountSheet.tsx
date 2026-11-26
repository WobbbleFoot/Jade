/**
 * Sign-in sheet: server address (required: Athena has no built-in account; self-hosters enter
 * their own server), username and password. The password is sent to core and never kept.
 */
import { useState } from "react";
import { Button, DialogClose, FormField, Sheet, TextField } from "../../design/primitives";
import type { AppError } from "../../ipc/bindings";
import { checkServerUrl, classifyError } from "./logic";
import { STRINGS } from "./strings";

const S = STRINGS.account;

export function AccountSheet({
  open,
  onOpenChange,
  onSignIn,
  initialServer = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSignIn: (endpoint: string, username: string, password: string) => Promise<AppError | null>;
  initialServer?: string;
}) {
  const [server, setServer] = useState(initialServer);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AppError | null>(null);
  const [touched, setTouched] = useState(false);

  const urlCheck = server.trim() === "" ? null : checkServerUrl(server);
  const serverError = !touched
    ? undefined
    : server.trim() === ""
      ? S.required
      : urlCheck === "invalid"
        ? S.badUrl
        : undefined;
  const ready = server.trim() !== "" && urlCheck !== "invalid" && user !== "" && password !== "";

  const submit = async () => {
    setTouched(true);
    if (!ready) return;
    setBusy(true);
    setFailure(null);
    const err = await onSignIn(server.trim(), user.trim(), password);
    setBusy(false);
    if (err) {
      setFailure(err);
      return;
    }
    setPassword("");
    onOpenChange(false);
  };

  const failKind = failure ? classifyError(failure) : null;
  const failText =
    failKind === "auth"
      ? STRINGS.errors.auth.body
      : failKind === "network"
        ? STRINGS.errors.network.body
        : failKind === "serverTooOld"
          ? STRINGS.errors.serverTooOld.body
          : failure
            ? STRINGS.errors.other.body
            : null;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={S.title}
      description={S.description}
      size="sm"
      footer={
        <>
          <DialogClose>
            <Button>{S.cancel}</Button>
          </DialogClose>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {S.submit}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label={S.server} description={S.serverHelp} error={serverError}>
          <TextField
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder={S.serverPlaceholder}
            value={server}
            onValueChange={setServer}
            onBlur={() => {
              setTouched(true);
            }}
            invalid={serverError !== undefined}
          />
        </FormField>
        {urlCheck === "insecure" && (
          <p role="note" className="text-callout text-warning-text">
            {S.insecure}
          </p>
        )}
        <FormField label={S.username}>
          <TextField autoComplete="username" value={user} onValueChange={setUser} />
        </FormField>
        <FormField label={S.password}>
          <TextField
            type="password"
            autoComplete="current-password"
            value={password}
            onValueChange={setPassword}
          />
        </FormField>
        {failText && (
          <p role="alert" className="text-callout text-danger-text">
            {failText}
          </p>
        )}
      </form>
    </Sheet>
  );
}
