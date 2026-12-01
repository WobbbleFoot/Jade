import { Folder, Mail } from "lucide-react";
import {
  Button,
  ColorPicker,
  Combobox,
  Form,
  FormField,
  FormRow,
  FormSection,
  SearchField,
  Select,
  Slider,
  Stepper,
  TagInput,
  TextArea,
  TextField,
  Toggle,
} from "../../design/primitives";
import { type AccentColor } from "../../design/theme";
import { useState } from "react";
import { Column, type GallerySection, Variant } from "./layout";

const TAGS = ["spanish", "spanish::verbs", "grammar", "grammar::past", "vocab"];

/** A live TagInput: type, Space/Enter/comma to commit, suggestions from a fixed list. */
function LiveTags() {
  const [tags, setTags] = useState<readonly string[]>(["spanish", "verbs"]);
  const [text, setText] = useState("");
  return (
    <TagInput
      aria-label="Tags"
      tags={tags}
      onTagsChange={setTags}
      removeLabel={(tag) => `Remove ${tag}`}
      inputValue={text}
      onInputValueChange={setText}
      suggestions={text === "" ? [] : TAGS.filter((t) => t.startsWith(text) && !tags.includes(t))}
      suggestionsLabel="Existing tags"
    />
  );
}

const DECKS = [
  { value: "spanish", label: "Spanish", detail: "Languages", icon: <Folder /> },
  { value: "verbs", label: "Spanish::Verbs", detail: "Languages" },
  { value: "anatomy", label: "Anatomy", detail: "Medicine" },
];

const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "custom", label: "Custom", disabled: true },
];

const colorLabel = (color: AccentColor) => color.charAt(0).toUpperCase() + color.slice(1);

export const INPUT_SECTIONS: GallerySection[] = [
  {
    id: "text-field",
    title: "TextField and TextArea",
    group: "Inputs",
    covers: ["TextField", "TextArea", "ClearButton"],
    render: () => (
      <>
        <Variant label="empty, filled + clear, adornment, sm">
          <Column>
            <TextField aria-label="Deck name" placeholder="Deck name" />
          </Column>
          <Column>
            <TextField aria-label="Filled" defaultValue="Spanish" clearLabel="Clear" />
          </Column>
          <Column>
            <TextField aria-label="Email" type="email" leading={<Mail />} placeholder="Email" />
          </Column>
          <Column>
            <TextField aria-label="Small" size="sm" defaultValue="Small" />
          </Column>
        </Variant>
        <Variant label="invalid, disabled, read-only">
          <Column>
            <TextField aria-label="Invalid" defaultValue="1m,10m" invalid />
          </Column>
          <Column>
            <TextField aria-label="Disabled" defaultValue="Disabled" disabled />
          </Column>
          <Column>
            <TextField aria-label="Read only" defaultValue="Read only" readOnly />
          </Column>
        </Variant>
        <Variant label="text area">
          <Column>
            <TextArea aria-label="Comment" placeholder="Comment" rows={3} />
          </Column>
          <Column>
            <TextArea aria-label="Auto grow" defaultValue={"One\nTwo\nThree"} autoGrow />
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "search-field",
    title: "SearchField",
    group: "Inputs",
    covers: ["SearchField"],
    render: () => (
      <>
        <Variant label="empty, with tokens, disabled">
          <Column>
            <SearchField aria-label="Search" clearLabel="Clear" placeholder="Search" />
          </Column>
          <Column>
            <SearchField
              aria-label="Search with tokens"
              clearLabel="Clear"
              defaultValue="is:due"
              tokens={[
                { id: "deck", label: "deck:Spanish", removeLabel: "Remove deck:Spanish" },
                { id: "tag", label: "tag:verbs", removeLabel: "Remove tag:verbs" },
              ]}
            />
          </Column>
          <Column>
            <SearchField aria-label="Disabled search" clearLabel="Clear" disabled />
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "tag-input",
    title: "TagInput",
    group: "Inputs",
    covers: ["TagInput"],
    render: () => (
      <>
        <Variant label="live (type, Space/Enter/comma), empty with placeholder">
          <Column>
            <LiveTags />
          </Column>
          <Column>
            <TagInput
              aria-label="Empty tags"
              tags={[]}
              onTagsChange={() => undefined}
              removeLabel={(tag) => `Remove ${tag}`}
              placeholder="Add tags"
            />
          </Column>
        </Variant>
        <Variant label="many tags wrap, long tag truncates, disabled, inside a FormField">
          <Column>
            <TagInput
              aria-label="Many tags"
              tags={[...TAGS, "a-very-long-tag-name-that-should-truncate::nested::deeply"]}
              onTagsChange={() => undefined}
              removeLabel={(tag) => `Remove ${tag}`}
            />
          </Column>
          <Column>
            <TagInput
              aria-label="Disabled tags"
              disabled
              tags={["locked"]}
              onTagsChange={() => undefined}
              removeLabel={(tag) => `Remove ${tag}`}
            />
          </Column>
          <Column>
            <FormField label="Tags" description="Space or Enter adds a tag.">
              <TagInput
                tags={["field"]}
                onTagsChange={() => undefined}
                removeLabel={(t) => `Remove ${t}`}
              />
            </FormField>
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "select",
    title: "Select and Combobox",
    group: "Inputs",
    covers: ["Select", "Combobox"],
    render: () => (
      <>
        <Variant label="select: bordered, plain, sm, placeholder, disabled">
          <Select aria-label="Theme" options={THEMES} defaultValue="system" />
          <Select aria-label="Plain" variant="plain" options={THEMES} defaultValue="dark" />
          <Select aria-label="Small" size="sm" options={THEMES} defaultValue="light" />
          <Select aria-label="Placeholder" options={THEMES} placeholder="Choose…" />
          <Select aria-label="Disabled" options={THEMES} defaultValue="light" disabled />
        </Variant>
        <Variant label="combobox: empty, selected, disabled">
          <Column>
            <Combobox
              aria-label="Deck"
              options={DECKS}
              placeholder="Choose a deck"
              emptyLabel="No decks"
              triggerLabel="Show decks"
            />
          </Column>
          <Column>
            <Combobox
              aria-label="Selected deck"
              options={DECKS}
              defaultValue="spanish"
              emptyLabel="No decks"
              triggerLabel="Show decks"
              clearLabel="Clear"
            />
          </Column>
          <Column>
            <Combobox
              aria-label="Disabled deck"
              options={DECKS}
              disabled
              emptyLabel="No decks"
              triggerLabel="Show decks"
            />
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "stepper-slider",
    title: "Stepper and Slider",
    group: "Inputs",
    covers: ["Stepper", "Slider"],
    render: () => (
      <>
        <Variant label="stepper: regular, unit, at min, disabled">
          <Stepper
            aria-label="New cards"
            defaultValue={20}
            decrementLabel="Decrease"
            incrementLabel="Increase"
          />
          <Stepper
            aria-label="Retention"
            defaultValue={0.9}
            step={0.01}
            min={0.7}
            max={0.99}
            format={{ style: "percent" }}
            decrementLabel="Decrease"
            incrementLabel="Increase"
          />
          <Stepper
            aria-label="Interval"
            defaultValue={0}
            min={0}
            unit="days"
            decrementLabel="Decrease"
            incrementLabel="Increase"
          />
          <Stepper
            aria-label="Disabled"
            defaultValue={5}
            disabled
            decrementLabel="Decrease"
            incrementLabel="Increase"
          />
        </Variant>
        <Variant label="slider: plain, ticks + bubble, disabled">
          <Column>
            <Slider aria-label="Volume" defaultValue={40} />
          </Column>
          <Column>
            <Slider
              aria-label="Desired retention"
              defaultValue={90}
              min={70}
              max={99}
              ticks={[70, 80, 90, 99]}
              bubble="always"
              formatValue={(v) => `${String(v)} %`}
            />
          </Column>
          <Column>
            <Slider aria-label="Disabled" defaultValue={60} disabled />
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "color-picker",
    title: "ColorPicker",
    group: "Inputs",
    covers: ["ColorPicker"],
    render: () => (
      <>
        <Variant label="enabled, disabled">
          <ColorPicker aria-label="Accent colour" defaultValue="blue" colorLabel={colorLabel} />
          <ColorPicker
            aria-label="Disabled accent"
            defaultValue="pink"
            colorLabel={colorLabel}
            disabled
          />
        </Variant>
      </>
    ),
  },
  {
    id: "form",
    title: "Form, FormSection, FormRow, FormField",
    group: "Inputs",
    covers: ["Form", "FormSection", "FormRow", "FormField"],
    onPage: true,
    render: () => (
      <Column wide>
        <Form aria-label="Deck options">
          <FormSection header="Daily limits" footer="Applies to this deck only.">
            <FormRow label="New cards/day" name="new">
              <Stepper defaultValue={20} decrementLabel="Decrease" incrementLabel="Increase" />
            </FormRow>
            <FormRow label="Bury siblings" description="Wait until tomorrow" name="bury">
              <Toggle defaultChecked />
            </FormRow>
            <FormRow label="Theme" name="theme">
              <Select options={THEMES} defaultValue="system" />
            </FormRow>
          </FormSection>
          <FormField
            label="Learning steps"
            description="Separate with spaces"
            error="Use spaces, not commas"
          >
            <TextField defaultValue="1m,10m" />
          </FormField>
          <FormField label="Description" disabled>
            <TextField defaultValue="Disabled field" />
          </FormField>
          <div className="flex justify-end">
            <Button type="submit">Save</Button>
          </div>
        </Form>
      </Column>
    ),
  },
];
