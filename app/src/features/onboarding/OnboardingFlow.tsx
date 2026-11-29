/**
 * First-run welcome (P11.17, DESIGN_SYSTEM §5.10): three short slides, then Import a deck / Try
 * the sample deck / Start empty. Controlled by `open`; `OnboardingHost` decides when to show it.
 * "Import" goes out on the command bus (`import`), so the import sheet is the one every other
 * entry point uses. The sample decks are created by core through `notes_add`.
 */
import { BookOpen, FileUp, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { Button } from "../../design/primitives/Button";
import { Dialog } from "../../design/primitives/Dialog";
import { Spinner } from "../../design/primitives/Spinner";
import { toast } from "../../design/primitives/toast-store";
import { defaultApi, ONBOARDING_DONE_KEY, type OnboardingApi } from "./api";
import { createSampleDecks } from "./sample";
import { STRINGS } from "./strings";

export type OnboardingChoice = "import" | "sample" | "empty" | "dismissed";

export interface OnboardingFlowProps {
  open: boolean;
  /** Called after the flow has recorded that it is done. */
  onClose: (choice: OnboardingChoice) => void;
  api?: OnboardingApi;
  /** After the sample decks exist. Default: go to Today. */
  onSampleCreated?: ((deckId: number) => void) | undefined;
}

const SLIDES = STRINGS.slides;
const LAST = SLIDES.length; // index of the choice step

const CHOICE =
  "flex w-full items-start gap-3 rounded-md bg-content p-3 text-start shadow-raised focus-visible:outline-2 focus-visible:outline-accent disabled:text-label-disabled";

export function OnboardingFlow({
  open,
  onClose,
  api = defaultApi,
  onSampleCreated,
}: OnboardingFlowProps) {
  const bus = useCommandBus();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const finish = async (choice: OnboardingChoice) => {
    await api.configSetJson(ONBOARDING_DONE_KEY, true).catch(() => null);
    setStep(0);
    onClose(choice);
  };

  const trySample = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { deckId } = await createSampleDecks(api);
      await api.decksSetCurrent(deckId);
      await finish("sample");
      toast.show({ title: STRINGS.toast.sampleReady, kind: "success" });
      if (onSampleCreated) onSampleCreated(deckId);
      else bus.dispatch("goToday", "program");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const onChoose = step === LAST;
  const slide = onChoose ? null : SLIDES[step];
  const title = slide ? slide.title : STRINGS.choose.title;
  const description = slide ? slide.body : STRINGS.choose.body;

  const footer = onChoose ? (
    <Button
      variant="plain"
      disabled={busy}
      onClick={() => {
        setStep(LAST - 1);
      }}
    >
      {STRINGS.back}
    </Button>
  ) : (
    <>
      <Button
        variant="plain"
        onClick={() => {
          setStep(LAST);
        }}
      >
        {STRINGS.skip}
      </Button>
      {step > 0 && (
        <Button
          onClick={() => {
            setStep(step - 1);
          }}
        >
          {STRINGS.back}
        </Button>
      )}
      <Button
        variant="primary"
        onClick={() => {
          setStep(step + 1);
        }}
      >
        {STRINGS.next}
      </Button>
    </>
  );

  const choices = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);
  /** Roving focus over the three choices: Up/Down/Home/End move, Tab leaves the group. */
  const onChoiceKey = (e: React.KeyboardEvent) => {
    const count = 3;
    let next: number | null = null;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (active + 1) % count;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = (active + count - 1) % count;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = count - 1;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
    choices.current[next]?.focus();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) void finish("dismissed");
      }}
      title={title}
      description={description}
      size="lg"
      dismissible={false}
      footer={footer}
    >
      <p className="text-footnote text-label-2">{STRINGS.progress(step + 1, LAST + 1)}</p>
      {onChoose && (
        <div
          role="group"
          aria-label={STRINGS.choose.title}
          className="flex flex-col gap-2"
          aria-busy={busy}
        >
          <span role="status" className="sr-only">
            {busy ? STRINGS.creating : ""}
          </span>
          <button
            type="button"
            className={CHOICE}
            ref={(el) => {
              choices.current[0] = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 0 ? 0 : -1}
            onFocus={() => {
              setActive(0);
            }}
            aria-label={STRINGS.choose.import}
            aria-describedby="onboarding-choice-import-hint"
            disabled={busy}
            onClick={() => {
              void finish("import").then(() => {
                bus.dispatch("import", "program");
              });
            }}
          >
            <FileUp aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            <span className="flex flex-col">
              <span className="text-headline text-label">{STRINGS.choose.import}</span>
              <span id="onboarding-choice-import-hint" className="text-subheadline text-label-2">
                {STRINGS.choose.importHint}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={CHOICE}
            ref={(el) => {
              choices.current[1] = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 1 ? 0 : -1}
            onFocus={() => {
              setActive(1);
            }}
            aria-label={STRINGS.choose.sample}
            aria-describedby="onboarding-choice-sample-hint"
            disabled={busy}
            onClick={() => {
              void trySample();
            }}
          >
            {busy ? (
              <Spinner className="mt-0.5 size-5 text-accent-text" />
            ) : (
              <Sparkles aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            )}
            <span className="flex flex-col">
              <span className="text-headline text-label">{STRINGS.choose.sample}</span>
              <span id="onboarding-choice-sample-hint" className="text-subheadline text-label-2">
                {STRINGS.choose.sampleHint}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={CHOICE}
            ref={(el) => {
              choices.current[2] = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 2 ? 0 : -1}
            onFocus={() => {
              setActive(2);
            }}
            aria-label={STRINGS.choose.empty}
            aria-describedby="onboarding-choice-empty-hint"
            disabled={busy}
            onClick={() => {
              void finish("empty");
            }}
          >
            <BookOpen aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            <span className="flex flex-col">
              <span className="text-headline text-label">{STRINGS.choose.empty}</span>
              <span id="onboarding-choice-empty-hint" className="text-subheadline text-label-2">
                {STRINGS.choose.emptyHint}
              </span>
            </span>
          </button>
          {failed && (
            <p role="alert" className="text-subheadline text-danger-text">
              {STRINGS.error.title}. {STRINGS.error.retry}.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
