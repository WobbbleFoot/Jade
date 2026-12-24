// STUDY-WIRE B: the host's own check before a card link reaches the system browser.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "../design/primitives/toast-store";
import { openCardLink } from "./open-link";

afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

const record = () => {
  const calls: { cmd: string; args: unknown }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
  });
  return calls;
};

it.each([
  ["https://example.org/a?b=c#d", "https://example.org/a?b=c#d"],
  ["HTTP://Example.org", "http://example.org/"],
])("opens %s in the system browser", async (url, opened) => {
  const calls = record();
  await openCardLink(url);
  expect(calls).toEqual([
    { cmd: "plugin:opener|open_url", args: expect.objectContaining({ url: opened }) as unknown },
  ]);
});

it.each([
  "tel:1",
  "mailtos:a@example.org",
  "file:///etc/passwd",
  "javascript:alert(1)",
  "jade://deck/1",
  "",
])("never opens %s", async (url) => {
  const calls = record();
  await openCardLink(url);
  expect(calls).toEqual([]);
});

it("opens 2,048 characters and no more, counted before and after normalising", async () => {
  const calls = record();
  const longest = "https://x.test/?q=".padEnd(2048, "a");
  await openCardLink(`${longest}a`);
  await openCardLink("https://x.test/?q=".padEnd(1000, "é")); // `%C3%A9` each
  await openCardLink(" ".repeat(2048) + "https://x.test/"); // trimmed by `new URL`
  expect(calls).toEqual([]);
  await openCardLink(longest);
  expect(calls).toHaveLength(1);
});

it("says so when the browser can't be opened", async () => {
  mockIPC(() => {
    throw new Error("no browser");
  });
  const show = vi.spyOn(toast, "show");
  await openCardLink("https://example.org/");
  expect(show).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Couldn’t open the link in your browser.", kind: "error" }),
  );
});
