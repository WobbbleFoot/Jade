# Screen reader walkthrough (P15.04b)

Purpose: you run each main flow on a real desktop with a screen reader and tick what you hear.
The automated tests (`app/e2e/a11y`) already prove focus order, visible focus, no keyboard traps and
zero axe violations. They cannot tell what a screen reader says. This document can.

Use a collection with a few decks and some due cards (the sample deck from the welcome flow is fine).
Do everything with the keyboard only. If you have to reach for the mouse, write down where.

## Set up

| | VoiceOver (macOS) | NVDA (Windows) | Orca (Linux) |
|---|---|---|---|
| Start | Cmd+F5 | Ctrl+Alt+N | Super+Alt+S |
| Stop | Cmd+F5 | Insert+Q | Super+Alt+S |
| Reader key ("VO", "NVDA key", "Orca key") | Ctrl+Option | Insert | Insert (or Caps Lock) |
| Read current item | VO+A reads all, VO+F3 current | NVDA+Up | Orca+I |
| Item list (headings, landmarks) | VO+U rotor | NVDA+F7 | Orca+Shift+H / Orca+Shift+L |

Tips

- Turn the reader's speech viewer on (VoiceOver: Caption Panel, NVDA: Speech Viewer, Orca: run
  `orca -r` from a terminal to see its log) so you can copy what it said.
- Tab and Shift+Tab move between controls. Arrow keys move inside a list, tree, menu or tab bar.
  Escape closes a window or menu and puts focus back where it was.
- Where "announces" is written below, the exact words depend on the reader. What matters is that
  the **name** (what it is called), the **role** (button, tab, dialog, heading...) and the
  **state** (selected, expanded, checked, disabled) are all spoken. Words in quotes are the name we
  expect to hear.
- Time passing is on the interface: do not rush. Pages load their content a moment after opening.

How to record a result: each step has a box. Tick it if you heard the expected thing. If not, write
what you heard next to it, the reader and its version, and the OS.

## 0. Every screen (do this once per reader)

1. [ ] Press Tab once after the window opens. Focus lands on a control inside the app, not on the
   window frame, and the reader says its name and role.
2. [ ] Open the landmark list. You hear: a "Sidebar" navigation area (a tree), a "Toolbar", and a
   "main" area named after the current screen ("Today", "Decks", ...).
3. [ ] Open the heading list. There is exactly one level 1 heading, the screen's title.
4. [ ] Press Tab repeatedly through the screen. Focus never gets stuck, and every control has a
   name (never just "button" or "unlabeled").
5. [ ] Narrow the window to under 700 px wide. The sidebar folds away. The toolbar button "Toggle
   Sidebar" says it is "not pressed"; pressing Enter on it shows the sidebar and it says "pressed".

## 1. First launch: the welcome guide

Steps

1. [ ] Start Athena on a fresh profile.
2. [ ] Focus moves into the welcome dialog. Announces: dialog, its title, then the first step's
   text.
3. [ ] Tab to "Next" and press Enter. The new step's title is spoken (not silence).
4. [ ] Go through all steps. The last one offers to create a sample deck. Press it.
5. [ ] Press Escape on an earlier run (start over if needed): the dialog closes and focus returns to
   a real control, not to the top of the window.

Expect: a dialog that says it is a dialog, a progress cue ("Step 2 of 4" or similar), no focus
leaking behind the dialog (Tab never reaches the sidebar while it is open).

## 2. Move around: sidebar, Today, Decks

Steps

1. [ ] Tab to the sidebar. Announces: tree, "Today", "selected", position ("1 of 4").
2. [ ] Down Arrow reads "Decks", "Browse", "Statistics". Enter opens one.
3. [ ] After opening a screen, the reader says the new screen title (the h1 / main area name). If
   it stays silent, note it.
4. [ ] Today: the due counts are read as sentences (for example "12 cards due"), not as lone
   numbers. A status message appears when counts change.
5. [ ] Decks: each deck row reads its name, then new / learning / due counts with their labels.
6. [ ] Open a deck. The screen announces the deck's name. Subdecks expand with Right Arrow and say
   "expanded"; Left Arrow says "collapsed".

## 3. Command palette (Ctrl+K, Cmd+K on macOS)

Steps

1. [ ] Press the shortcut. Announces: dialog "Command Palette", then the field
   "Search actions and screens", combobox.
2. [ ] Type "Settings". As the list changes you hear the number of results or the first option
   ("Settings", "1 of N"), without moving focus out of the field.
3. [ ] Down Arrow reads the next option. Enter runs it. The palette closes and the screen
   announces its new title.
4. [ ] Escape closes the palette and focus returns to where it was before.

## 4. Study (the most important flow)

Steps

1. [ ] From a deck with due cards, choose "Study Now". The deck name is announced as the heading.
2. [ ] The card front is read as text. Images are announced by their alt text or "image" if none.
3. [ ] Focus is on "Show Answer" (button). Space or Enter reveals the answer, and the **answer is
   spoken automatically** (live region), or at worst reachable with one Tab or arrow press.
4. [ ] Four grade buttons: "Again", "Hard", "Good", "Easy", each with the next interval when
   known ("Good, 3 days"). The keys 1 to 4 also grade; after grading the next card's front is
   spoken.
5. [ ] "Undo" is reachable and says what it will undo.
6. [ ] When the queue is empty a "Congratulations" message is spoken without the user searching
   for it.
7. [ ] Timer and counts (new, learning, review) are readable on demand and are not read on every
   second tick.

Card content comes from the user's own templates, so it can be less accessible than the app.
Judge only the app controls and the order of reading.

## 5. Add a note

Steps

1. [ ] Open Add (toolbar button "Add"). The window or sheet announces its title; focus is on the
   first field.
2. [ ] Each field announces its field name ("Front", "Back"), "edit", and any text in it.
3. [ ] Note type and deck pickers announce "Note type: Basic" and "Deck: ..." with role
   (combobox or button with a list) and open with Enter or Space, close with Escape.
4. [ ] Tag field: type a tag, press Space or Enter. The tag is announced as added ("Tag added" or
   the tag in a list); Backspace on an empty field announces the removal.
5. [ ] Save: a toast "Note added" is spoken (status message) without moving focus.

## 6. Browse

Steps

1. [ ] Tab to the search field. Announces "Search", edit.
2. [ ] Type a search and press Enter. The result count is spoken ("24 cards").
3. [ ] Tab into the results grid. Announces: table or grid, column names, "row 1 of 24".
4. [ ] Arrow keys move between rows; each row reads the cells in order with column headers.
5. [ ] Enter on a row opens the editor beside it. Focus moves into it and its fields are named.
6. [ ] Escape from the editor returns focus to the same row.
7. [ ] Right-click equivalent (Shift+F10 or the context menu key) opens a menu: "menu" role, items
   announce name and shortcut, Escape closes it and focus returns to the row.

## 7. Deck options and Settings

Steps

1. [ ] Open Settings (palette or Ctrl+comma). The tab list announces "tab list", the selected tab
   "selected", "1 of N".
2. [ ] Left and Right Arrow move between tabs. The panel content changes and is named after the
   tab.
3. [ ] Toggles announce "switch" or "checkbox" and "on" or "off". Sliders and steppers announce
   their value and unit ("20 new cards per day").
4. [ ] Change a value, then close with the Save control: confirmation is spoken.
5. [ ] Deck options: each section is a group with a name; error messages for invalid values are
   spoken when they appear ("must be between 0 and 9999").

## 8. Import, export and sync

Steps

1. [ ] Open Import (palette: "Import"). A dialog or sheet is announced with its title; Tab stays
   inside it.
2. [ ] The file picker is the operating system's own: it is outside Athena and already accessible.
3. [ ] During import, progress is announced at sensible intervals (not every percent), and the
   result is spoken when finished ("Imported 120 notes, 3 skipped").
4. [ ] Escape closes the sheet and returns focus to where you came from.
5. [ ] Sync: the sign-in fields have names ("Email", "Password"), a wrong password produces a
   spoken error, success produces a spoken status.

## 9. Menus and the Windows "Menu" button (Windows only)

1. [ ] Tab to "Menu". Announces "Menu", "button", "collapsed" (menu button).
2. [ ] Enter, Space or Down Arrow opens it. Announces "menu" and the first item.
3. [ ] Right Arrow opens a submenu ("File", "Edit", ...), Left Arrow closes it. Escape closes the
   menu and focus returns to the "Menu" button.

## 10. Appearance preferences (not a reader step, but check once)

1. [ ] Turn on your OS Reduce Motion: no sliding or zooming animation remains, only quick fades.
2. [ ] Turn on your OS high contrast (or Increase Contrast): text and focus outlines are clearly
   visible everywhere.
3. [ ] Set text size to the largest in Settings: nothing is cut off, and the page does not scroll
   sideways.

## Report back

For each reader, send: the OS and reader version, the list of steps that failed with what you
heard, and any step where you needed the mouse. Anything that fails is a bug against the screen
named in the section heading.
