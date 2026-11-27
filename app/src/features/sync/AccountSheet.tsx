/**
 * Sign-in sheet: server address (required: Athena has no built-in account; self-hosters enter
 * their own server), username and password. The password is sent to core and never kept.
 */
import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { DialogClose, Sheet } from "../../design/primitives/Dialog";
import { FormField } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { TextField } from "../../design/primitives/TextField";
import type { AppError } from "../../ipc/bindings";
import { checkServerUrl, classifyError } from "./logic";
import { STRINGS } from "./strings";

const S = STRINGS.account;

export function AccountSheet({
  open,
  onOpenChange,
  onSignIn,
  onRegister,
  initialServer = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSignIn: (endpoint: string, username: string, password: string) => Promise<AppError | null>;
  /** Offered as "Create account" when given. */
  onRegister?: (endpoint: string, username: string, password: string) => Promise<AppError | null>;
  initialServer?: string;
}) {
  const [mode, setMode] = useState<"signIn" | "create">("signIn");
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
    const act = mode === "create" && onRegister ? onRegister : onSignIn;
    const err = await act(server.trim(), user.trim(), password);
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
    failKind === null || failKind === "cancelled" ? null : STRINGS.errors[failKind].body;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={S.title}
      description={mode === "create" ? S.createDescription : S.description}
      size="sm"
      footer={
        <>
          <DialogClose>
            <Button>{S.cancel}</Button>
          </DialogClose>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {mode === "create" ? S.createSubmit : S.submit}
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
        {onRegister && (
          <SegmentedControl
            aria-label={S.mode}
            fullWidth
            value={mode}
            onValueChange={(next) => {
              setMode(next);
              setFailure(null);
            }}
            options={[
              { value: "signIn", label: S.modeSignIn },
              { value: "create", label: S.modeCreate },
            ]}
          />
        )}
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
            autoComplete={mode === "create" ? "new-password" : "current-password"}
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
