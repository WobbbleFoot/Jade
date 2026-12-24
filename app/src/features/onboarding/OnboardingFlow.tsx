/**
 * First-run welcome (P11.17, DESIGN_SYSTEM §5.10): three short slides, then Import a deck / Try
 * the sample deck / Start empty. Controlled by `open`; `OnboardingHost` decides when to show it.
 * "Import" goes out on the command bus (`import`), so the import sheet is the one every other
 * entry point uses. The sample decks are created by core through `notes_add`.
 */
import { BookOpen, FileUp, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { Button } from "../../design/primitives/Button";
import { Dialog } from "../../design/primitives/Dialog";
import { Spinner } from "../../design/primitives/Spinner";
import { TILE_ON_SHEET, TILE_PADDING } from "../../design/primitives/Tile";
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
  /** The step to open on (0-based; 3 is the start choices). For the gallery. Default 0. */
  initialStep?: number | undefined;
}

const SLIDES = STRINGS.slides;
const LAST = SLIDES.length; // index of the choice step

/**
 * A start choice is a tile you press (§3, §5.10): on the dialog it takes the quiet fill
 * (TILE_ON_SHEET), flat at rest. `press` lays its --fill-2 wash over that fill on hover (half)
 * and press (full), so both read as a darker step of the same grey; the focus ring follows the
 * tile's radius.
 */
const CHOICE = `${TILE_ON_SHEET} ${TILE_PADDING.md} press flex w-full items-start gap-4 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:text-label-disabled`;

export function OnboardingFlow({
  open,
  onClose,
  api = defaultApi,
  onSampleCreated,
  initialStep = 0,
}: OnboardingFlowProps) {
  const bus = useCommandBus();
  const [step, setStep] = useState(initialStep);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Where the keyboard starts on each step: Next on a slide (Return goes on, never skips), the
  // first tile on the choices.
  const start = useRef<HTMLButtonElement>(null);
  const pressed = useRef<HTMLButtonElement | null>(null);
  const goTo = (next: number, from: HTMLButtonElement) => {
    pressed.current = from;
    setStep(next);
  };
  // A button that left with its step would drop focus to the page.
  useEffect(() => {
    if (pressed.current && !pressed.current.isConnected) start.current?.focus();
    pressed.current = null;
  }, [step]);

  /**
   * Each step puts focus on its next button, so a held Return would run through the slides and
   * into "Import a deck": only its first press counts.
   */
  const ignoreHeldReturn = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  };

  const finish = async (choice: OnboardingChoice) => {
    await api.configSetJson(ONBOARDING_DONE_KEY, true, true).catch(() => null);
    setStep(0);
    onClose(choice);
  };

  const trySample = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { deckId } = await createSampleDecks(api);
      const current = await api.decksSetCurrent(deckId);
      if (current.status === "error" && isForAnotherCollection(current.error))
        throw new Error(current.error.message);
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

  // Skip sits on the leading edge, so Back appearing on slide 2 never moves it; Next is last and
  // the one filled pill (owner: "Keep all three").
  const footer = onChoose ? (
    <Button
      // Its own button: without a key React would turn the slides' Skip into it, focus and all.
      key="back-to-slides"
      variant="plain"
      disabled={busy}
      onKeyDown={ignoreHeldReturn}
      onClick={(e) => {
        goTo(LAST - 1, e.currentTarget);
      }}
    >
      {STRINGS.back}
    </Button>
  ) : (
    <>
      <Button
        variant="plain"
        className="me-auto"
        onKeyDown={ignoreHeldReturn}
        onClick={(e) => {
          goTo(LAST, e.currentTarget);
        }}
      >
        {STRINGS.skip}
      </Button>
      {step > 0 && (
        <Button
          variant="plain"
          onKeyDown={ignoreHeldReturn}
          onClick={(e) => {
            goTo(step - 1, e.currentTarget);
          }}
        >
          {STRINGS.back}
        </Button>
      )}
      <Button
        ref={start}
        variant="primary"
        onKeyDown={ignoreHeldReturn}
        onClick={(e) => {
          goTo(step + 1, e.currentTarget);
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
    ignoreHeldReturn(e);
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
      title={<span className="block text-display">{title}</span>}
      description={<span className="block text-lead">{description}</span>}
      size="lg"
      dismissible={false}
      initialFocus={start}
      footer={footer}
    >
      <p className="text-ui text-label-2">{STRINGS.progress(step + 1, LAST + 1)}</p>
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
            data-tile=""
            className={CHOICE}
            ref={(el) => {
              choices.current[0] = el;
              start.current = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 0 ? 0 : -1}
            onFocus={() => {
              setActive(0);
            }}
            aria-describedby="onboarding-choice-import-hint"
            disabled={busy}
            onClick={() => {
              void finish("import").then(() => {
                bus.dispatch("import", "program");
              });
            }}
          >
            <FileUp aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            <span className="sr-only">{STRINGS.choose.import}</span>
            <span aria-hidden className="flex flex-col">
              <span className="text-reading font-semibold text-label">{STRINGS.choose.import}</span>
              <span id="onboarding-choice-import-hint" className="text-ui text-label-2">
                {STRINGS.choose.importHint}
              </span>
            </span>
          </button>
          <button
            type="button"
            data-tile=""
            className={CHOICE}
            ref={(el) => {
              choices.current[1] = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 1 ? 0 : -1}
            onFocus={() => {
              setActive(1);
            }}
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
            <span className="sr-only">{STRINGS.choose.sample}</span>
            <span aria-hidden className="flex flex-col">
              <span className="text-reading font-semibold text-label">{STRINGS.choose.sample}</span>
              <span id="onboarding-choice-sample-hint" className="text-ui text-label-2">
                {STRINGS.choose.sampleHint}
              </span>
            </span>
          </button>
          <button
            type="button"
            data-tile=""
            className={CHOICE}
            ref={(el) => {
              choices.current[2] = el;
            }}
            onKeyDown={onChoiceKey}
            tabIndex={active === 2 ? 0 : -1}
            onFocus={() => {
              setActive(2);
            }}
            aria-describedby="onboarding-choice-empty-hint"
            disabled={busy}
            onClick={() => {
              void finish("empty");
            }}
          >
            <BookOpen aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
            <span className="sr-only">{STRINGS.choose.empty}</span>
            <span aria-hidden className="flex flex-col">
              <span className="text-reading font-semibold text-label">{STRINGS.choose.empty}</span>
              <span id="onboarding-choice-empty-hint" className="text-ui text-label-2">
                {STRINGS.choose.emptyHint}
              </span>
            </span>
          </button>
          {failed && (
            <p role="alert" className="text-ui text-danger-text">
              {STRINGS.error.title}. {STRINGS.error.retry}.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
