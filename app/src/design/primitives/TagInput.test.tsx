/** TagInput (DS-3, request from ui-authoring P11.06b): a token field for note tags. */
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../testing";
import { FormField } from "./Field";
import { TagInput, type TagInputProps, splitTags } from "./TagInput";

function Harness(
  props: Partial<TagInputProps> & { initial?: string[]; spy?: (t: string[]) => void },
) {
  const { initial = [], spy, ...rest } = props;
  const [tags, setTags] = useState<string[]>(initial);
  return (
    <TagInput
      aria-label="Tags"
      removeLabel={(tag) => `Remove ${tag}`}
      tags={tags}
      onTagsChange={(next) => {
        spy?.([...next]);
        setTags([...next]);
      }}
      {...rest}
    />
  );
}

const input = () => screen.getByRole("combobox", { name: "Tags" });
const chips = () =>
  within(screen.getByRole("list", { name: "Tags" }))
    .queryAllByRole("listitem")
    .map((li) => li.textContent);

describe("splitTags", () => {
  it("splits on whitespace and commas, drops empties", () => {
    expect(splitTags("  a b,c\u3000d\n")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("TagInput", () => {
  it("has no search icon and is not a search box", () => {
    const { container } = renderThemed(<Harness />);
    expect(input()).toHaveAttribute("type", "text");
    expect(container.querySelector(".lucide-search")).toBeNull();
  });

  it("commits a tag on Space, Enter and comma, and on blur", async () => {
    const user = userEvent.setup();
    renderThemed(<Harness />);
    await user.type(input(), "verbs ");
    await user.type(input(), "spanish{Enter}");
    await user.type(input(), "a1,");
    await user.type(input(), "later");
    expect(chips()).toEqual(["verbs", "spanish", "a1"]);
    expect(input()).toHaveValue("later");
    await user.tab();
    expect(chips()).toEqual(["verbs", "spanish", "a1", "later"]);
    expect(input()).toHaveValue("");
  });

  it("ignores duplicates case-insensitively and splits pasted text", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    renderThemed(<Harness initial={["Verbs"]} spy={spy} />);
    await user.click(input());
    await user.paste("verbs nouns  grammar::past ");
    expect(chips()).toEqual(["Verbs", "nouns", "grammar::past"]);
    expect(spy).toHaveBeenCalledOnce();
  });

  it("removes tags with the chip button and with Backspace at the start", async () => {
    const user = userEvent.setup();
    renderThemed(<Harness initial={["a", "b", "c"]} />);
    await user.click(screen.getByRole("button", { name: "Remove b" }));
    expect(chips()).toEqual(["a", "c"]);
    await user.click(input());
    await user.keyboard("{Backspace}");
    expect(chips()).toEqual(["a"]);
  });

  it("does not commit while an IME composition is in progress", () => {
    const spy = vi.fn();
    renderThemed(<Harness spy={spy} />);
    const el = input();
    fireEvent.compositionStart(el);
    fireEvent.change(el, { target: { value: "にほん " } });
    fireEvent.keyDown(el, { key: "Enter", isComposing: true });
    expect(spy).not.toHaveBeenCalled();
    fireEvent.compositionEnd(el);
    fireEvent.keyDown(el, { key: "Enter" });
    expect(spy).toHaveBeenLastCalledWith(["にほん"]);
  });

  it("adds a picked suggestion", async () => {
    const user = userEvent.setup();
    function WithSuggestions() {
      const [text, setText] = useState("");
      return (
        <Harness
          inputValue={text}
          onInputValueChange={setText}
          suggestions={
            text === "" ? [] : ["spanish", "spanish::verbs"].filter((s) => s.startsWith(text))
          }
          suggestionsLabel="Existing tags"
        />
      );
    }
    renderThemed(<WithSuggestions />);
    await user.type(input(), "spa");
    await user.click(await screen.findByRole("option", { name: "spanish::verbs" }));
    expect(chips()).toEqual(["spanish::verbs"]);
    expect(input()).toHaveValue("");
  });

  it("takes its name from a surrounding FormField label", () => {
    renderThemed(
      <FormField label="Tags">
        <TagInput tags={["x"]} onTagsChange={() => undefined} removeLabel={(t) => `Remove ${t}`} />
      </FormField>,
    );
    expect(input()).toBeInTheDocument();
  });
});
