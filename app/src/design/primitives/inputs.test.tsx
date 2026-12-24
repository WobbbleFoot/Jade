/**
 * Inputs and forms (DESIGN_SYSTEM §3, §7; plan P10.03): keyboard behaviour, labelling,
 * aria-describedby for help and errors, IME composition in the search field, large lists.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../testing";
import {
  COMBOBOX_POPUP,
  COMBOBOX_VIRTUALIZE_AT,
  ColorPicker,
  Combobox,
  type ComboboxOption,
  Form,
  FORM_SECTION_BODY,
  FormField,
  FormRow,
  FormSection,
  SearchField,
  Select,
  Slider,
  SLIDER_BUBBLE_HIDDEN,
  Stepper,
  TagInput,
  TextArea,
  TextField,
  Toggle,
} from ".";
import * as primitives from ".";
import { foldText, matchesQuery } from "./filter";

function describedBy(element: HTMLElement): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? `#${id}?`).join(" | ");
}

describe("FormField", () => {
  it("labels the control and lists help + error in aria-describedby", () => {
    renderThemed(
      <FormField label="Deck name" description="Shown in the sidebar" error="Name is taken">
        <TextField defaultValue="Spanish" />
      </FormField>,
    );
    const input = screen.getByRole("textbox", { name: "Deck name" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(describedBy(input)).toContain("Shown in the sidebar");
    expect(describedBy(input)).toContain("Name is taken");
  });

  it("is valid without an error and drops it from aria-describedby", () => {
    renderThemed(
      <FormField label="Deck name" description="Help">
        <TextField />
      </FormField>,
    );
    const input = screen.getByRole("textbox", { name: "Deck name" });
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(describedBy(input)).toBe("Help");
  });

  it.each([
    ["TextField", (id: string) => <TextField aria-describedby={id} />],
    ["TextArea", (id: string) => <TextArea aria-describedby={id} />],
  ])(
    "%s: a caller's aria-describedby is added to the field's help and error, not swapped for them",
    (_, control) => {
      renderThemed(
        <>
          <p id="own-hint">Own hint</p>
          <FormField label="Deck name" description="Help" error="Name is taken">
            {control("own-hint")}
          </FormField>
        </>,
      );
      const described = describedBy(screen.getByRole("textbox", { name: "Deck name" }));
      expect(described).toContain("Own hint");
      expect(described).toContain("Help");
      expect(described).toContain("Name is taken");
      expect(described).not.toContain("?");
    },
  );

  it("a standalone field keeps a caller's aria-describedby as it is", () => {
    renderThemed(
      <>
        <p id="own-hint">Own hint</p>
        <TextField aria-label="Name" aria-describedby="own-hint" />
      </>,
    );
    expect(describedBy(screen.getByRole("textbox", { name: "Name" }))).toBe("Own hint");
  });

  it("TextArea: rows set a minimum height that also holds while it grows with its content", () => {
    renderThemed(<TextArea aria-label="Script" rows={4} autoGrow />);
    const area = screen.getByRole("textbox", { name: "Script" });
    // field-sizing: content ignores `rows`, so the height comes from this variable.
    expect(area.style.getPropertyValue("--rows")).toBe("4");
    expect(area.className).toContain("var(--rows)*1lh");
    expect(area).toHaveClass("field-sizing-content");
  });

  it("TextArea: passes wrap, autoCapitalize and autoCorrect through, and can be set in `ui` text", () => {
    renderThemed(
      <TextArea aria-label="Script" wrap="off" autoCapitalize="off" autoCorrect="off" text="ui" />,
    );
    const area = screen.getByRole("textbox", { name: "Script" });
    expect(area).toHaveAttribute("wrap", "off");
    expect(area).toHaveAttribute("autocapitalize", "off");
    expect(area).toHaveAttribute("autocorrect", "off");
    expect(area).toHaveClass("text-ui");
    expect(area).not.toHaveClass("text-reading");
  });

  it("validates inline on blur and announces the message through aria-describedby", async () => {
    const user = userEvent.setup();
    renderThemed(
      <FormField label="Steps" validate={(v) => (String(v).includes(",") ? "Use spaces" : null)}>
        <TextField />
      </FormField>,
    );
    const input = screen.getByRole("textbox", { name: "Steps" });
    await user.type(input, "1m,10m");
    expect(screen.queryByText("Use spaces")).toBeNull();
    await user.tab();
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(describedBy(input)).toContain("Use spaces");
    });

    await user.clear(input);
    await user.type(input, "1m 10m");
    await user.tab();
    await waitFor(() => {
      expect(input).not.toHaveAttribute("aria-invalid", "true");
    });
  });
});

describe("TextField", () => {
  it("clears with the clear button, keeps focus in the field, and the button isn't a tab stop", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <TextField
        aria-label="Name"
        defaultValue="abc"
        clearLabel="Clear"
        onValueChange={onChange}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Name" });
    const clear = screen.getByRole("button", { name: "Clear" });
    expect(clear).toHaveAttribute("tabindex", "-1");
    await user.click(clear);
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("is controlled and marks standalone invalid", async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [v, setV] = useState("");
      return <TextField aria-label="Name" value={v} onValueChange={setV} invalid={v === "x"} />;
    }
    renderThemed(<Controlled />);
    const input = screen.getByRole("textbox", { name: "Name" });
    await user.type(input, "x");
    expect(input).toHaveValue("x");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("TextArea is labelled by its FormField", async () => {
    const user = userEvent.setup();
    renderThemed(
      <FormField label="Comment">
        <TextArea autoGrow />
      </FormField>,
    );
    const area = screen.getByRole("textbox", { name: "Comment" });
    expect(area.tagName).toBe("TEXTAREA");
    await user.type(area, "one{Enter}two");
    expect(area).toHaveValue("one\ntwo");
  });
});

describe("Stepper", () => {
  it("steps with arrows and buttons, clamps to min/max, and is labelled by its row", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <FormRow label="New cards/day">
        <Stepper
          defaultValue={9}
          min={0}
          max={10}
          onValueChange={onChange}
          decrementLabel="Decrease"
          incrementLabel="Increase"
        />
      </FormRow>,
    );
    const input = screen.getByRole("textbox", { name: "New cards/day" });
    await user.click(input);
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveValue("10");
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveValue("10");
    const decrease = screen.getByRole("button", { name: "Decrease" });
    expect(decrease).toHaveAttribute("tabindex", "-1");
    await user.click(decrease);
    expect(input).toHaveValue("9");
    expect(onChange).toHaveBeenLastCalledWith(9, "decrement-press");
  });

  // A-I18N-DIGITS: Base UI's own field refuses Bengali digits at the key press and on paste.
  it.each([
    ["Arabic-Indic", "٢٥"],
    ["Persian", "۲۵"],
    ["Bengali", "২৫"],
  ])("takes %s digits, typed or pasted, as the same number", async (_name, digits) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <Stepper
        aria-label="Limit"
        defaultValue={1}
        onValueChange={onChange}
        decrementLabel="-"
        incrementLabel="+"
      />,
    );
    const input = screen.getByRole("textbox", { name: "Limit" });
    await user.clear(input);
    await user.type(input, digits);
    expect(onChange).toHaveBeenLastCalledWith(25, "input-change");
    expect(input).toHaveValue("25");
    await user.tab();
    expect(input).toHaveValue("25");

    await user.clear(input);
    await user.paste(digits);
    expect(onChange.mock.lastCall?.[0]).toBe(25);
    await user.tab();
    expect(input).toHaveValue("25");
  });

  it.each(["25 ", "25 days", "٢٥ ", "٢٥ يوم", "۲۵ ", "۲۵ روز", "২৫ ", "২৫ দিন"])(
    "takes the number of a pasted %j",
    async (text) => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      renderThemed(
        <Stepper
          aria-label="Limit"
          defaultValue={1}
          onValueChange={onChange}
          decrementLabel="-"
          incrementLabel="+"
        />,
      );
      const input = screen.getByRole("textbox", { name: "Limit" });
      await user.clear(input);
      await user.paste(text);
      expect(onChange).toHaveBeenLastCalledWith(25, "input-paste");
      await user.tab();
      expect(input).toHaveValue("25");
    },
  );

  // Rewriting the text while an input method composes makes it insert the digit twice (Chromium).
  it.each([
    ["Arabic-Indic", "٢", "٢٥"],
    ["Persian", "۲", "۲۵"],
    ["Bengali", "২", "২৫"],
    ["Western", "2", "25"],
  ])("leaves %s digits alone while an input method composes them", async (_name, one, two) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <Stepper
        aria-label="Limit"
        defaultValue={1}
        onValueChange={onChange}
        decrementLabel="-"
        incrementLabel="+"
      />,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Limit" });
    await user.click(input);
    fireEvent.compositionStart(input);
    for (const text of [one, two]) {
      fireEvent.input(input, { target: { value: `1${text}` }, isComposing: true });
      expect(input).toHaveValue(`1${text}`);
    }
    fireEvent.compositionEnd(input, { data: two });
    expect(input).toHaveValue("125");
    expect(onChange).toHaveBeenLastCalledWith(125, "input-change");
    await user.tab();
    expect(input).toHaveValue("125");
    expect(onChange).toHaveBeenLastCalledWith(125, "input-change");
  });

  it("a cancelled composition leaves the number as it was", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Stepper aria-label="Limit" defaultValue={1} decrementLabel="-" incrementLabel="+" />,
    );
    const input = screen.getByRole("textbox", { name: "Limit" });
    await user.click(input);
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: "1২" }, isComposing: true });
    fireEvent.input(input, { target: { value: "1" }, isComposing: true });
    fireEvent.compositionEnd(input, { data: "" });
    expect(input).toHaveValue("1");
    await user.type(input, "২");
    expect(input).toHaveValue("12");
  });

  it("keeps the caret when a local digit is typed in the middle", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Stepper aria-label="Limit" defaultValue={19} decrementLabel="-" incrementLabel="+" />,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Limit" });
    await user.type(input, "২৩", { initialSelectionStart: 1, initialSelectionEnd: 1 });
    expect(input).toHaveValue("1239");
    expect(input.selectionStart).toBe(3);
  });

  it("does not look disabled at its min or max (only a disabled input greys the frame)", () => {
    renderThemed(
      <Stepper
        aria-label="Interval"
        defaultValue={0}
        min={0}
        decrementLabel="-"
        incrementLabel="+"
      />,
    );
    // At min the decrement <button> is disabled; a bare `has-disabled:` matched it and greyed the
    // value to 1.9:1 contrast (axe, P10.07). The frame must key off the text control only.
    expect(screen.getByRole("button", { name: "-" })).toBeDisabled();
    expect(primitives.INPUT_FRAME).not.toMatch(/(^|\s)has-disabled:/);
    expect(primitives.INPUT_FRAME).toContain(
      "has-[:is(input,textarea):disabled]:text-label-disabled",
    );
  });

  // Review AW-PRIM round 1: a fixed w-32 clipped "20 min" to "2C min" and "99,999" to "99,99"
  // once the text grew to 17 px. The field is as wide as its widest value, in `ch`, so it grows
  // with the text size; nothing outside sets a width that could clip it.
  it.each([
    [{ max: 99_999 }, "99,999"],
    [{ max: 60 }, "60"],
    [{ min: -5, max: 5 }, "-5"],
    [{}, "99,999"],
  ])("is wide enough for its widest value %o (%s)", (limits, widest) => {
    renderThemed(
      <Stepper
        aria-label="Limit"
        defaultValue={1}
        decrementLabel="-"
        incrementLabel="+"
        locale="en"
        {...limits}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Limit" });
    expect(input.style.minWidth).toBe(`${String(widest.length + 1)}ch`);
    const root = input.closest("[class*='inline-flex']");
    expect(root?.className ?? "").not.toMatch(/(^|\s)w-\d/);
  });
});

describe("Slider", () => {
  it("moves with the keyboard and announces the formatted value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <Slider
        label="Volume"
        defaultValue={50}
        step={10}
        ticks={[0, { value: 50, label: "50" }, 100]}
        formatValue={(v) => `${String(v)} percent`}
        onValueChange={onChange}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Volume" });
    expect(slider).toHaveAttribute("aria-valuetext", "50 percent");
    act(() => {
      slider.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith(60);
    expect(slider).toHaveAttribute("aria-valuetext", "60 percent");
    await user.keyboard("{End}");
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(document.querySelectorAll("[data-tick]")).toHaveLength(3);
    expect(document.querySelector("[data-bubble]")).toHaveTextContent("100 percent");
  });

  it("drops the bubble's scale under Reduce Motion (opacity only)", () => {
    expect(SLIDER_BUBBLE_HIDDEN).toContain("motion-safe:scale-90");
    expect(SLIDER_BUBBLE_HIDDEN).not.toMatch(/(^|\s)scale-90/);
  });
});

describe("Select", () => {
  const options = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark", disabled: true },
  ] as const;

  it("option lang/dir attributes are set when given", async () => {
    const user = userEvent.setup();
    renderThemed(
      <FormField label="Language">
        <Select
          options={[
            { value: "en", label: "English" },
            { value: "ar", label: "العربية", lang: "ar", dir: "rtl" },
          ]}
          defaultValue="en"
        />
      </FormField>,
    );
    await user.click(screen.getByRole("combobox", { name: /Language/ }));
    const listbox = await screen.findByRole("listbox");
    const ar = within(listbox).getByRole("option", { name: "العربية" });
    expect(ar).toHaveAttribute("lang", "ar");
    expect(ar).toHaveAttribute("dir", "rtl");
    const en = within(listbox).getByRole("option", { name: "English" });
    expect(en).not.toHaveAttribute("lang");
    expect(en).not.toHaveAttribute("dir");
  });

  // SELECT-TRIGGER-LANG: closed, the trigger reads the chosen option in its own language, so a
  // screen reader uses the right voice and the text runs the right way.
  it("the closed trigger shows the chosen option with its lang and dir", () => {
    renderThemed(
      <FormField label="Language">
        <Select
          options={[
            { value: "en", label: "English" },
            { value: "ar", label: "العربية", lang: "ar", dir: "rtl" },
          ]}
          defaultValue="ar"
        />
      </FormField>,
    );
    const shown = screen.getByText("العربية");
    expect(shown.closest("[lang]")).toHaveAttribute("lang", "ar");
    expect(shown.closest("[dir]")).toHaveAttribute("dir", "rtl");
  });

  it("the closed trigger adds no lang or dir for an option without them", () => {
    renderThemed(
      <FormField label="Language">
        <Select options={[{ value: "en", label: "English" }]} defaultValue="en" />
      </FormField>,
    );
    const trigger = screen.getByRole("combobox", { name: /Language/ });
    expect(trigger.querySelector("[lang]")).toBeNull();
    expect(trigger.querySelector("[dir]")).toBeNull();
  });

  it("is labelled by its field, shows the value, and picks with the keyboard", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <FormField label="Theme">
        <Select options={options} defaultValue="system" onValueChange={onChange} />
      </FormField>,
    );
    const trigger = screen.getByRole("combobox", { name: /Theme/ });
    expect(trigger).toHaveTextContent("System");
    act(() => {
      trigger.focus();
    });
    await user.keyboard("{ArrowDown}");
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByRole("option", { name: "Dark" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(within(listbox).getByRole("option", { name: "Light" }));
    expect(onChange).toHaveBeenCalledWith("light");
    await waitFor(() => {
      expect(trigger).toHaveTextContent("Light");
    });
  });
});

const DECKS: ComboboxOption[] = [
  { value: "1", label: "Español" },
  { value: "2", label: "Spanish::Vocab", keywords: ["words"] },
  { value: "3", label: "Japanese" },
];

describe("Combobox", () => {
  it("filters accent-insensitively, picks with Enter, and shows the empty label", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <FormField label="Deck">
        <Combobox
          options={DECKS}
          onValueChange={onChange}
          emptyLabel="No decks"
          triggerLabel="Show decks"
        />
      </FormField>,
    );
    const input = screen.getByRole("combobox", { name: "Deck" });
    await user.type(input, "espa");
    const listbox = await screen.findByRole("listbox");
    expect(
      within(listbox)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Español"]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith("1");
    expect(input).toHaveValue("Español");

    await user.clear(input);
    await user.type(input, "words");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Spanish::Vocab"]);
    await user.clear(input);
    await user.type(input, "zzz");
    expect(await screen.findByText("No decks")).toBeInTheDocument();
  });

  it(`windows lists longer than ${String(COMBOBOX_VIRTUALIZE_AT)} options`, async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 5000 }, (_, i) => ({
      value: String(i),
      label: `Deck ${String(i)}`,
    }));
    renderThemed(
      <Combobox aria-label="Deck" options={many} emptyLabel="None" triggerLabel="Show decks" />,
    );
    await user.click(screen.getByRole("button", { name: "Show decks" }));
    const listbox = await screen.findByRole("listbox");
    const rendered = within(listbox).getAllByRole("option");
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(100);
    expect(rendered[0]).toHaveAttribute("aria-setsize", "5000");
  });

  it("a windowed list still scrolls after a search with no match (LIST-CLICKS, finding 63)", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 5000 }, (_, i) => ({
      value: String(i),
      label: `Deck ${String(i)}`,
    }));
    renderThemed(
      <Combobox aria-label="Deck" options={many} emptyLabel="None" triggerLabel="Show decks" />,
    );
    const input = screen.getByRole("combobox", { name: "Deck" });
    await user.type(input, "zz");
    expect(await screen.findByText("None")).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "deck");
    await screen.findByRole("option", { name: "Deck 0" });
    const scroller = screen.getByRole("listbox").querySelector("[data-virtual]");
    if (!scroller) throw new Error("no windowed list");
    scroller.scrollTop = 32 * 1000;
    fireEvent.scroll(scroller);
    expect(await screen.findByRole("option", { name: "Deck 1000" })).toBeInTheDocument();
  });

  it("pops in with scale only when motion is allowed", () => {
    expect(COMBOBOX_POPUP).toContain("motion-reduce:scale-100");
  });
});

describe("SearchField", () => {
  function setup(props: Partial<Parameters<typeof SearchField>[0]> = {}) {
    const onSearch = vi.fn();
    renderThemed(
      <SearchField
        aria-label="Search"
        clearLabel="Clear"
        onSearch={onSearch}
        searchDelayMs={0}
        {...props}
      />,
    );
    return { onSearch, input: screen.getByRole("combobox", { name: "Search" }) };
  }

  it("does not search mid IME composition, and searches the composed text once it ends", () => {
    const { onSearch, input } = setup();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "にほ" } });
    fireEvent.change(input, { target: { value: "日本" } });
    // Enter that confirms the IME candidate is not a search.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onSearch).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { data: "日本" });
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenLastCalledWith("日本");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSearch).toHaveBeenCalledTimes(2);
  });

  it("debounces typing and searches immediately on Enter", async () => {
    const user = userEvent.setup();
    const { onSearch, input } = setup({ searchDelayMs: 5000 });
    await user.type(input, "is:due");
    expect(onSearch).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSearch.mock.calls).toEqual([["is:due"]]);
  });

  function setupOwned(searchDelayMs: number) {
    const onSearch = vi.fn();
    function Harness() {
      const [text, setText] = useState("");
      return (
        <>
          <SearchField
            aria-label="Search"
            clearLabel="Clear"
            value={text}
            onValueChange={setText}
            onSearch={onSearch}
            searchDelayMs={searchDelayMs}
          />
          <button
            onClick={() => {
              setText("deck:Spanish");
            }}
          >
            Spanish
          </button>
        </>
      );
    }
    renderThemed(<Harness />);
    const input = screen.getByRole("combobox", { name: "Search" });
    return {
      onSearch,
      input,
      // One change event with the whole text, as a paste sends it.
      paste: (value: string) => fireEvent.change(input, { target: { value } }),
      ownerSearches: () => {
        fireEvent.click(screen.getByRole("button", { name: "Spanish" }));
        expect(input).toHaveValue("deck:Spanish");
      },
    };
  }

  it("searches a repeated query once the owner has changed the text (LIST-CLICKS, finding 62)", () => {
    const { onSearch, paste, ownerSearches } = setupOwned(0);
    paste("dog");
    expect(onSearch.mock.calls).toEqual([["dog"]]);
    ownerSearches();
    paste("dog");
    expect(onSearch.mock.calls).toEqual([["dog"], ["dog"]]);
  });

  it("a search still waiting for its delay doesn't undo the owner's (LIST-CLICKS)", () => {
    vi.useFakeTimers();
    try {
      const { onSearch, paste, ownerSearches } = setupOwned(150);
      paste("dog");
      ownerSearches();
      vi.advanceTimersByTime(1000);
      expect(onSearch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't repeat the search in force when typing returns to it", () => {
    vi.useFakeTimers();
    try {
      const { onSearch, input } = setup({ searchDelayMs: 150 });
      const type = (value: string) => fireEvent.change(input, { target: { value } });
      type("dog");
      vi.advanceTimersByTime(150);
      type("dogs");
      type("dog");
      vi.advanceTimersByTime(1000);
      expect(onSearch.mock.calls).toEqual([["dog"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Escape clears the text (after closing any list); the clear button searches ''", async () => {
    const user = userEvent.setup();
    const { onSearch, input } = setup({ defaultValue: "cat" });
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(input).toHaveValue("");
    expect(onSearch).toHaveBeenLastCalledWith("");
    await user.type(input, "dog");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("");
  });

  it("removes the last token with Backspace at the start and via the chip button", async () => {
    const user = userEvent.setup();
    const onTokenRemove = vi.fn();
    const { input } = setup({
      tokens: [
        { id: "deck", label: "deck:Spanish", removeLabel: "Remove deck:Spanish" },
        { id: "due", label: "is:due", removeLabel: "Remove is:due" },
      ],
      onTokenRemove,
    });
    expect(describedBy(input)).toContain("deck:Spanish");
    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(onTokenRemove).toHaveBeenLastCalledWith("due");
    await user.click(screen.getByRole("button", { name: "Remove deck:Spanish" }));
    expect(onTokenRemove).toHaveBeenLastCalledWith("deck");
  });

  it("offers recents when empty and suggestions when typing; picking one searches it", async () => {
    const user = userEvent.setup();
    const onSuggestionSelect = vi.fn();
    function Harness() {
      const [text, setText] = useState("");
      return (
        <SearchField
          aria-label="Search"
          clearLabel="Clear"
          value={text}
          onValueChange={setText}
          onSearch={onSearch}
          searchDelayMs={0}
          recents={["tag:verbs"]}
          recentsLabel="Recent searches"
          suggestions={text ? [{ id: "d", value: `deck:${text}`, detail: "Deck" }] : []}
          suggestionsLabel="Suggestions"
          onSuggestionSelect={onSuggestionSelect}
        />
      );
    }
    const onSearch = vi.fn();
    renderThemed(<Harness />);
    const input = screen.getByRole("combobox", { name: "Search" });
    await user.click(input);
    const recents = await screen.findByRole("listbox", { name: "Recent searches" });
    expect(within(recents).getByRole("option")).toHaveTextContent("tag:verbs");

    await user.type(input, "spa");
    const suggestions = await screen.findByRole("listbox", { name: "Suggestions" });
    expect(within(suggestions).getByRole("option")).toHaveTextContent("deck:spa");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(input).toHaveValue("deck:spa");
    expect(onSearch).toHaveBeenLastCalledWith("deck:spa");
    expect(onSuggestionSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "d" }));
  });
});

describe("ColorPicker", () => {
  it("is a named radio group of named swatches moved by arrow keys", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(
      <ColorPicker
        aria-label="Accent colour"
        colors={["blue", "purple", "graphite"]}
        defaultValue="blue"
        colorLabel={(c) => c.toUpperCase()}
        onValueChange={onChange}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Accent colour" });
    const blue = within(group).getByRole("radio", { name: "BLUE" });
    expect(blue).toHaveAttribute("aria-checked", "true");
    expect(blue).toHaveAttribute("data-accent", "blue");
    act(() => {
      blue.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith("purple");
  });
});

describe("Grouped form", () => {
  it("names sections by header, describes them by footer, labels row controls, submits values", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderThemed(
      <Form aria-label="Settings" onSubmit={onSubmit}>
        <FormSection header="Review" footer="Applies to all decks">
          <FormRow label="Play sounds" name="sounds">
            <Toggle />
          </FormRow>
          <FormRow label="Nickname" description="Shown when syncing" name="nick">
            <TextField defaultValue="Ana" />
          </FormRow>
        </FormSection>
        <button type="submit">Save</button>
      </Form>,
    );
    const section = screen.getByRole("group", { name: "Review" });
    expect(section).toHaveAccessibleDescription("Applies to all decks");
    const toggle = within(section).getByRole("switch", { name: "Play sounds" });
    await user.click(toggle);
    const nick = within(section).getByRole("textbox", { name: "Nickname" });
    expect(describedBy(nick)).toBe("Shown when syncing");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ nick: "Ana", sounds: true }));
  });
});

describe("new look (DESIGN_SYSTEM §3)", () => {
  it("text inputs and the grouped form use the new type tokens, no resting shadow and token heights", () => {
    const { container } = renderThemed(
      <Form aria-label="Look">
        <FormField label="Name" description="Help" error="Taken">
          <TextField defaultValue="a" clearLabel="Clear" />
        </FormField>
        <FormField label="Small">
          <TextField size="sm" />
        </FormField>
        <TextArea aria-label="Comment" />
        <FormSection header="Group" footer="Footnote">
          <FormRow label="Row" description="Row help">
            <TextField />
          </FormRow>
        </FormSection>
        <SearchField
          aria-label="Search"
          clearLabel="Clear"
          tokens={[{ id: "deck", label: "deck:Spanish", removeLabel: "Remove deck:Spanish" }]}
          onTokenRemove={() => undefined}
        />
        <TagInput
          aria-label="Tags"
          tags={["verbs"]}
          onTagsChange={() => undefined}
          removeLabel={(tag) => `Remove ${tag}`}
        />
      </Form>,
    );
    const classes = [...container.querySelectorAll("[class]")].map(
      (el) => el.getAttribute("class") ?? "",
    );
    const old =
      /(^|[\s:])(text-(body|callout|subheadline|footnote|headline|title-\d|large-title|numeral-xl)|shadow-raised)(\s|$)/;
    expect(classes.filter((c) => old.test(c))).toEqual([]);

    // A field is at least 36 px (--control-field), at either size.
    // By role: Base UI's Autocomplete also renders hidden inputs.
    const fields = [...screen.getAllByRole("textbox"), ...screen.getAllByRole("combobox")];
    expect(fields).toHaveLength(6);
    for (const field of fields) {
      const frame = field.tagName === "TEXTAREA" ? field : field.parentElement;
      expect(frame).toHaveClass("text-reading");
      // A text area's minimum is the larger of the field height and its rows.
      expect(frame?.className).toMatch(
        field.tagName === "TEXTAREA"
          ? /min-h-\[max\(var\(--control-field\),/
          : /(^|\s)min-h-\(--control-field\)(\s|$)/,
      );
    }

    // The group is a tile; its rows are at least 44 px (--row-list).
    const tile = container.querySelector("[data-tile]");
    expect(tile).toHaveClass("rounded-xl", "bg-content");
    expect(tile?.firstElementChild).toHaveClass("min-h-(--row-list)");
  });
});

describe("FormSection surface (DESIGN_SYSTEM §3 Tile)", () => {
  it("defaults to the window tile: the body class is unchanged", () => {
    const { container } = renderThemed(
      <FormSection header="Group">
        <FormRow label="Row">
          <TextField />
        </FormRow>
      </FormSection>,
    );
    expect(container.querySelector("[data-tile]")?.className).toBe(FORM_SECTION_BODY);
  });

  it("on a sheet, the body takes the quiet fill and stays a tile", () => {
    const { container } = renderThemed(
      <FormSection header="Group" surface="sheet">
        <FormRow label="Row">
          <TextField />
        </FormRow>
      </FormSection>,
    );
    const body = container.querySelector("[data-tile]");
    expect(body).not.toBeNull();
    expect(body).toHaveClass("bg-fill-3", "rounded-xl", "flex", "divide-y", "px-3");
    expect(body).not.toHaveClass("bg-content");
  });
});

describe("filter", () => {
  it("folds case, accents and whitespace", () => {
    expect(foldText("  Ésta  ES\tÑ ")).toBe("esta es n");
  });
  it("needs every query word somewhere in the haystacks", () => {
    expect(matchesQuery("spa vo", "Spanish::Vocab")).toBe(true);
    expect(matchesQuery("vo spa", "Spanish::Vocab")).toBe(true);
    expect(matchesQuery("spa kanji", "Spanish::Vocab")).toBe(false);
    expect(matchesQuery("words", "Spanish", "words")).toBe(true);
    expect(matchesQuery("   ", "anything")).toBe(true);
  });
});

describe("class contract", () => {
  it("snapshots the exported input/form class constants (visual changes are reviewed diffs)", () => {
    const names = Object.keys(primitives)
      .filter((k) =>
        /^(INPUT_|TEXT_AREA|STEPPER_|SLIDER_|SELECT_|COMBOBOX_|SEARCH_|COLOR_|FIELD_|FORM)/.test(k),
      )
      .sort();
    const snapshot = Object.fromEntries(
      names.map((k) => [k, primitives[k as keyof typeof primitives]]),
    );
    expect(snapshot).toMatchSnapshot();
  });
});
