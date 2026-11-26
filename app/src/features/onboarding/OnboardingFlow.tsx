/**
 * First-run welcome (P11.17, DESIGN_SYSTEM §5.10): three short slides, then Import a deck / Try
 * the sample deck / Start empty. Controlled by `open`; `OnboardingHost` decides when to show it.
 * "Import" goes out on the command bus (`import`), so the import sheet is the one every other
 * entry point uses. The sample decks are created by core through `notes_add`.
 */
import { BookOpen, FileUp, Sparkles } from "lucide-react";
import { useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { Button, Dialog, Spinner, toast } from "../../design/primitives";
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
  "flex w-full items-start gap-3 rounded-md bg-content p-3 text-left shadow-raised focus-visible:outline-2 focus-visible:outline-accent disabled:text-label-disabled";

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
        <div className="flex flex-col gap-2" aria-busy={busy}>
          <span role="status" className="sr-only">
            {busy ? STRINGS.creating : ""}
          </span>
          <button
            type="button"
            className={CHOICE}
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
              <span className="text-subheadline text-label-2">{STRINGS.choose.importHint}</span>
            </span>
          </button>
          <button
            type="button"
            className={CHOICE}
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
              <span className="text-subheadline text-label-2">{STRINGS.choose.sampleHint}</span>
            </span>
          </button>
          <button
            type="button"
            className={CHOICE}
            disabled={busy}
            onClick={() => {
              void finish("empty");
            }}
          >
            <BookOpen aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            <span className="flex flex-col">
              <span className="text-headline text-label">{STRINGS.choose.empty}</span>
              <span className="text-subheadline text-label-2">{STRINGS.choose.emptyHint}</span>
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
