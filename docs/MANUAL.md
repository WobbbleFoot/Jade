# Jade manual

This manual is for Jade v1. It runs on Linux, on Windows, and on macOS 14 or newer. To install Jade, see the [README](../README.md). The app's icon is two cards, the front one with a J.

Keys are written for Linux and Windows. On a Mac, press Cmd where the manual says Ctrl, and Option where it says Alt. Where a Mac differs in another way, the manual says so. The menus in the app show the keys for your computer.

On Linux and macOS the menus are in the menu bar. On Windows, choose the **Menu** button in the toolbar.

## Contents

1. [Getting started](#getting-started)
2. [Importing from Anki](#importing-from-anki)
3. [Importing text and CSV files](#importing-text-and-csv-files)
4. [Studying](#studying)
5. [Adding and editing](#adding-and-editing)
6. [Browse and search](#browse-and-search)
7. [Deck options](#deck-options)
8. [FSRS explained](#fsrs-explained)
9. [Custom study and filtered decks](#custom-study-and-filtered-decks)
10. [Statistics and Insights](#statistics-and-insights)
11. [Backups and restoring](#backups-and-restoring)
12. [Check Database and damaged collections](#check-database-and-damaged-collections)
13. [Moving back to Anki](#moving-back-to-anki)
14. [Settings](#settings)
15. [Privacy](#privacy)
16. [Known limits in v1](#known-limits-in-v1)
17. [Troubleshooting](#troubleshooting)
18. [Keyboard shortcuts](#keyboard-shortcuts)

## Getting started

### The first start

If you used an older version of Jade on this computer, read [Coming from an older version of Jade](#coming-from-an-older-version-of-jade) first.

Jade opens with three short slides about how it works. Choose **Next**, or **Skip**. Then pick one of these:

- **Import a deck**, if you have a file from Anki or from someone else.
- **Try the sample deck**, to look around first. You get two small decks: world capitals and a guide to the shortcuts.
- **Start empty**, to make your own cards.

You can see the slides again with **Help > Welcome Guide**.

### Coming from an older version of Jade

The first time you open this version, Jade copies your data into a new folder. This happens once. The old folder stays as it is, as a copy.

If it takes more than a moment, you see **Moving your data to a new folder…**. Wait until Jade opens by itself. With many pictures and sounds this can take a few minutes.

Afterwards one of these messages can appear:

- **Your data has moved**: your cards are in the new folder now. The message says where the old one is, and **Show in Folder** opens it. Check that all your cards are there before you delete the old folder. If the message says that something wasn't found, or that some media or backups on another disk are still in use, do what it says and don't delete those.
- **Jade found older data**: this version already had cards of its own, so Jade changed nothing. The message explains how to use the older cards instead.
- **These are your older cards**: the new folder was gone, so Jade brought the cards in from the old one again. Newer work may be missing. If you moved the new folder yourself, close Jade, move the folder it has just made somewhere else, and put yours back.
- **Jade couldn't move your data**: Jade doesn't start, and it changed nothing in the old folder. The message says why. Usually an older version is still open, the disk is full, or a disk isn't connected. Fix that and open Jade again.
- **Jade can't find your cards**: the folder is there, but the cards in it aren't. If they are on another disk, connect it and open Jade again.

From now on, use only this version. What you do in the old one stays there.

The [README](../README.md#where-your-cards-are) lists the folders.

### The words Jade uses

A note is what you write, for example a word and its translation. The boxes you write in are its fields. Jade makes one or more cards from each note. The note type decides which fields a note has and which cards it makes. A deck is a pile of cards, and it can have other decks inside it.

### The main window

The sidebar has **Today**, **Decks**, **Browse** and **Statistics**, with **Settings** at the bottom. The toolbar has **Back**, **Forward**, **Search** and **Add**.

**Today** is where you start each day. It says how many cards are waiting and about how long they will take. **Study All** studies every deck. Below it are up to eight decks that have cards due, each with its own **Study** button. The streak counts the days in a row you studied, and the map shows the last 12 weeks.

Blue means new cards, orange means cards you are learning, and green means reviews.

If you don't know where something is, press Ctrl+K. The **Command Palette** opens, and you can type a few letters of what you want.

![The Today screen: a greeting, how many cards are waiting, the Study All button, a 12-day streak with a calendar, and the decks below.](images/today-light.webp)

### Decks

**Decks** in the sidebar lists all your decks.

- To make one, choose **New Deck** and type a name. To put it inside another deck, write both names with `::` between them, for example `Japanese::Kanji`. You can also drag one deck onto another.
- To open a deck's page, click its name. The page has **Study Now**, **Custom Study…**, **Options** and **Browse Deck**, and a chart of the next days. **Browse Deck** shows the cards of that deck.
- For everything else, point at a deck and choose its ••• button, or right-click it: **Study**, **Add Cards…**, **Statistics**, **Options…**, **Rename**, **Export…** and **Delete**.

Deleting a deck deletes its cards and their review history too. Jade asks first, and **Undo** right after brings everything back. The Default deck can't be deleted.

### Profiles

A profile is a separate collection, with its own cards, settings and backups. Two people can share a computer this way. Choose **File > Switch Profile…** to make, open, rename or delete one. Deleting a profile also deletes its backups, and it can't be undone.

## Importing from Anki

### Bring everything over

This copies your whole Anki collection, with your review history.

1. In Anki, sync first if you also use it on a phone, so the newest reviews are on this computer.
2. In Anki, choose **File > Export**. Pick the collection package (`.colpkg`) and include media.
3. In Jade, choose **File > Import…**, then **Choose File…**, and pick the file.
4. Jade asks **Replace your whole collection?** Everything in the open Jade profile is replaced by the file. If you already have cards there that you want to keep, choose **Cancel** and make a new profile first.
5. Choose **Replace Collection**.

Jade makes a backup of your cards before it replaces anything. The backup has no pictures and sounds, and files with the same names are replaced too. If you already have a `.colpkg` backup made by Anki, you can import that the same way, but it may not contain your pictures and sounds.

From then on, study in one app only. Reviews you do in Anki don't reach Jade, or the other way round.

### Bring one deck

Use a deck package (`.apkg`). Shared decks from the internet come in this form too. Choose **File > Import…**, drag the file onto the Jade window, or open it from your file manager. If your file manager doesn't offer Jade, use the menu.

The choices:

- **Include learning progress** brings the review history and due dates. Keep it on for your own decks. Turn it off for a deck from someone else, so all cards start as new.
- **Include deck options** brings the settings saved with the deck.
- **Update notes** and **Update note types** say what happens when you already have a note or note type from this deck. **If newer** is the usual choice.
- **Merge note types** joins your version of a note type with the one in the file. Leave it off unless you changed the note type and want to keep your extra fields.

Jade backs up your collection before the import. It opens `.apkg` files up to 4 GB and `.colpkg` files up to 8 GB.

Afterwards Jade shows how many notes were **Added**, **Updated**, left alone as **Duplicates**, or **Skipped**. **Browse Imported** shows them.

### What looks different

- Scheduling and search work as they do in Anki.
- Note types and their styling come along. If a deck's cards rely on an Anki add-on, that part won't work.
- Pictures that a deck loads from a website stay blank. See [Privacy](#privacy).
- If your Anki collection still uses the older scheduling (SM-2), it stays that way in Jade. To change to FSRS, turn it on in **Settings > Advanced**. See [FSRS explained](#fsrs-explained).

## Importing text and CSV files

Jade reads `.csv`, `.tsv` and `.txt` files with one note per line. A spreadsheet can save such a file. Save it as UTF-8. Jade can't read other text files and says so.

1. Choose **File > Import…** and pick the file, or drag it onto the window.
2. Check **Separated by**. The preview shows whether the columns look right.
3. Choose the **Note type** and the **Deck**.
4. Under **Field mapping**, choose which column goes into which field. One column must go into the first field.
5. **Existing notes** says what to do when a note is already there: **Update** it, **Keep current**, or **Import as duplicate**.
6. **Tags for all notes** adds tags to everything you import.
7. Choose **Import**.

Turn on **Allow HTML in fields** only if the file contains HTML code. Files that Anki exported as text start with lines such as `#separator:Tab`. Jade reads those and fills in the choices for you.

## Studying

### A review

1. Read the front and try to remember the answer.
2. Press Space, or choose **Show Answer**.
3. Say how it went.

| Button    | Key         | When to press it                         |
| --------- | ----------- | ---------------------------------------- |
| **Again** | 1           | You didn't remember it.                  |
| **Hard**  | 2           | You remembered it, with a lot of effort. |
| **Good**  | 3, or Space | You remembered it.                       |
| **Easy**  | 4           | You knew it at once.                     |

Hard counts as remembered. If you forgot the card, press Again, or Jade will wait too long before it shows the card again.

Each button shows when the card comes back, for example "in 4 days". You can hide these times in **Settings > Study**. There you can also turn on **Two answer buttons (Again / Good)**.

The bar at the top shows how many new, learning and review cards are left. The round button at its start is **End Session**. You can stop at any time, because every answer is saved as you give it.

![A card in Study with its answer showing, and the four buttons Again, Hard, Good and Easy with the time until the card comes back.](images/study-answer.webp)

### Typed answers

Some cards have a box for your answer. Type it and press Enter. Jade shows what you typed above the right answer: green for letters that are right, red for wrong ones, grey for missing ones. The typing doesn't grade the card. You still choose a button, and Good is ready for Enter. A deck can change these colours.

To make such cards, use the note type **Basic (type in the answer)**.

### Sounds

Sounds on a card play by themselves. Press R to hear them again. To stop them from starting by themselves, turn on **Don't play audio automatically** in the deck options.

After the answer, R plays the question's sound and the answer's sound. The deck option **Skip question audio when replaying the answer** leaves out the question.

Press V to record your own voice and compare it with the card. Jade keeps no copy of that recording.

Some cards speak with a computer voice. They need a voice for that language installed in your system.

### Links

Click a link on a card to open it in your browser.

A mail link asks first: **Open your email app?** Jade shows the whole link, so you can see who the mail would go to.

- **Allow Once** opens your email app this time.
- **Always Allow** opens it and doesn't ask again on this computer.
- **Cancel** does nothing.

To be asked again after **Always Allow**, go to **Settings > Study** and turn off **Open email links on cards without asking**. That switch is only there once you have chosen **Always Allow**.

### The timer

Turn on **Show answer timer** in **Settings > Study** for every deck, or in the deck options for some decks. It shows how long you have been on the card. **Stop timer on answer** in the deck options stops the clock when you see the answer.

If you walk away from the computer, Jade counts at most 60 seconds for that card. You can change this with **Maximum answer seconds** in the deck options.

**Session time limit** in **Settings > Study** tells you when your time is up. You can then choose **Continue** or **End Session**.

### Undo

Press Z or Ctrl+Z to take back your last answer. For five seconds after each answer there is also an **Undo** button in the bar.

Undo works almost everywhere in Jade, up to 30 steps back. Redo is Ctrl+Y, or Cmd+Shift+Z on a Mac. When you close Jade, the list of steps is gone.

While you write in a field, Ctrl+Z takes back your typing in that field. While you draw masks on a picture, it takes back the last mask. Everywhere else it takes back the last change to your cards.

An **Undo** button in a message only takes back what that message is about. If you did something else since then, Jade says so. Use **Edit > Undo** in that case.

### Other things you can do with a card

Choose the ••• button, or use the key.

| Action            | Key              | What it does                                              |
| ----------------- | ---------------- | --------------------------------------------------------- |
| **Edit Note**     | E                | Opens the note so you can fix it.                         |
| **Flag**          | Ctrl+1 to Ctrl+7 | Puts a colour on the card. The same key again removes it. |
| **Mark Note**     | *                | Adds the tag `marked`, or removes it.                     |
| **Bury Card**     | -                | Hides the card until tomorrow.                            |
| **Bury Note**     | =                | Hides all cards of the note until tomorrow.               |
| **Suspend Card**  | @                | Hides the card until you bring it back in Browse.         |
| **Suspend Note**  | !                | Does the same for all cards of the note.                  |
| **Card Info**     | I                | Shows the card's history.                                 |
| **Deck Options…** | O                | Opens the options of the card's deck.                     |
| **Delete Note**   | Ctrl+Backspace   | Deletes the note and all its cards.                       |

If Z or Ctrl+Backspace does nothing, you have probably clicked on the card itself. Click beside the card, or use the ••• button.

### Cards you keep forgetting

When you have forgotten a card 8 times, Jade tags it `leech` and tells you. Rewriting the card usually helps more than another ten reviews. Split it into smaller cards, or add a picture or an example. In the deck options you can change the number, or let Jade suspend such cards.

### When you are done

**Session complete** shows how long you studied and how many answers you remembered. **Keep going** appears if other decks still have cards due. The deck's page says **Done for today** and why, for example that you reached today's limit. **Unbury Cards** on that page brings buried cards back.

## Adding and editing

### Add a note

1. Choose **Add** in the toolbar, or press Ctrl+N.
2. Pick the **Note type** and the **Deck**.
3. Fill in the fields.
4. Choose **Add**, or press Ctrl+Enter.

**Preview** (Ctrl+P) shows the cards you will get. **History** lists the notes you just added, so you can fix one. The pin beside a field keeps its text for the next note, which helps when you add many similar cards. If a note with the same first field exists, Jade warns you, and **Show Duplicates** opens it in Browse.

If you close the window with text in it, Jade asks first.

Which note type to pick:

- **Basic** makes one card: front and back.
- **Basic (and reversed card)** makes two, one in each direction.
- **Basic (optional reversed card)** makes the second one only if you fill in the extra field.
- **Basic (type in the answer)** asks you to type.
- **Cloze** hides words in a sentence.
- **Image Occlusion** hides parts of a picture.

You can change these or make your own in **Go > Note Types**.

![The Add window: a question in Front, its answer in Back, and a preview of the card on the right.](images/add-window.webp)

### Tags

Type tags at the bottom, separated by spaces. A tag can't contain a space. Use `::` for a tag inside a tag, for example `biology::cells`.

### Formatting

Click in a field and the format bar appears, with bold, italic, colours, lists, links and more. Bold, italic and underline are Ctrl+B, Ctrl+I and Ctrl+U.

When you paste text, Jade keeps its basic formatting. Hold Shift while you paste to get plain text.

### Pictures and sounds

Choose the picture button beside the field (**Add Picture or Sound to** and the field's name) and pick a file. You can also paste a picture, or drag a picture or sound file into the field. A file can be up to 100 MB. Jade puts a copy in your collection, so you can delete the original.

If you copy text from a web page, its pictures may still point to the website, and then they won't show on the card. Copy such a picture by itself and paste it.

To record a sound, choose the microphone beside the field, then **Stop**, then **Insert**.

### Cloze: hiding words

1. Choose the note type **Cloze** and type a sentence.
2. Select the word to hide.
3. Press Ctrl+Shift+C. The word becomes `{{c1::word}}`.

Do it again with another word and you get `c2`, which is a second card. To hide two words on the same card, use Ctrl+Alt+Shift+C for the second one. You can add a hint: `{{c1::Paris::capital of France}}`.

### Formulas

Choose **MathJax Inline** in the format bar for a formula inside a line, or **MathJax Block** for one on its own line. Write it in LaTeX, for example `\frac{1}{2}` or `x^2`.

While you edit, you see the formula's code. The card and the preview show the real formula.

To change a formula later, choose the button beside the field named "Edit HTML of" and the field's name, and change the text between `\(` and `\)`.

### Image occlusion: hiding parts of a picture

1. In the Add window, pick the note type **Image Occlusion**.
2. Paste a picture, or choose **Choose Image…**.
3. Pick **Rectangle**, **Ellipse** or **Polygon** and draw over the parts to hide. For a polygon, click each corner and press Enter at the end.
4. Under **Mode**, choose **Hide all, guess one** to keep everything covered, or **Hide one, guess one** to cover only the part you are asked about.
5. Fill in **Header** or **Back extra** if you like.
6. Choose **Save**.

![The image occlusion editor: a drawing of a flower with a mask over each of its four labels, and the list of masks beside it.](images/occlusion.webp)

Each mask becomes one card. To hide several parts on one card, select them and choose **Group**.

Ctrl+Z takes back the last thing you did to the masks.

To change the masks of a note you already have, select it in Browse and choose **Edit Masks…**.

### Editing later

Press E while you study, or select a card in **Browse** and change it in the **Editor** on the right. Browse saves as you type. When you press E in Study, you choose **Save** yourself.

### Note types

**Go > Note Types** is for changing how cards look. **Fields** lists the boxes. **Cards** has the front, the back and the **Styling**, written in HTML and CSS. **Options** has the sort field and LaTeX settings.

Choose **Save** to keep your changes. If you leave without saving, Jade asks first. Removing a field or a card type deletes its content from every note of that type, so Jade asks you to confirm.

## Browse and search

**Browse** (Ctrl+B) lists all your cards. Choose **Notes** instead of **Cards** to see each note once. Select a row, and its note opens on the right, where you can edit it or see a **Preview**.

The **View** button picks the columns and the row height. Click a column's title to sort by it. The sidebar in Browse finds cards by deck, tag, flag, note type or state with one click.

![Browse: a search for the word capital, the matching cards in a list, and the selected card's fields beside it.](images/browse.webp)

### Searching

Press Ctrl+F, type, and press Enter. These work as in Anki:

| Type this                         | To find                                                             |
| --------------------------------- | ------------------------------------------------------------------- |
| `dog`                             | notes with "dog" anywhere, also inside a word                       |
| `dog cat`                         | notes with both words                                               |
| `dog or cat`                      | notes with one of them                                              |
| `-cat`                            | notes without "cat"                                                 |
| `"a dog"`                         | exactly these words                                                 |
| `front:dog`                       | notes whose Front field is exactly "dog"                            |
| `front:*dog*`                     | notes with "dog" somewhere in Front                                 |
| `deck:Spanish`                    | the Spanish deck and the decks in it                                |
| `tag:verbs`                       | notes with this tag                                                 |
| `tag:none`                        | notes without tags                                                  |
| `is:due`                          | cards due now                                                       |
| `is:new`, `is:learn`, `is:review` | cards in that state                                                 |
| `is:suspended`, `is:buried`       | suspended or buried cards                                           |
| `flag:1`                          | red flag (2 orange, 3 green, 4 blue, 5 pink, 6 turquoise, 7 purple) |
| `added:7`                         | added in the last 7 days                                            |
| `rated:7:1`                       | answered Again in the last 7 days                                   |
| `prop:lapses>3`                   | forgotten more than 3 times                                         |
| `prop:ivl>=30`                    | cards that wait 30 days or more between reviews                     |

You can combine them: `deck:Spanish (tag:verbs or tag:nouns) -is:suspended`. If a name has a space in it, put quotes around the whole term: `"deck:My Spanish"`.

To find "café" when you type `cafe`, turn on **Ignore accents in search (slower)** in **Settings > Editing**.

### Changing many cards at once

Select cards with Shift+click or Ctrl+click, then use the **Actions** button or right-click.

- **Change Deck…** (Ctrl+D) moves them.
- **Change Note Type…** turns them into another kind of note. Select notes of one type only.
- **Add Tags…** (Ctrl+Shift+A) and **Remove Tags…** (Ctrl+Alt+Shift+A) change tags.
- **Toggle Suspend** (Ctrl+J) suspends cards or brings them back.
- **Set Due Date…** (Ctrl+Shift+D) plans them for a day. `0` is today, `1` is tomorrow, and `3-7` is a random day in that range.
- **Reset to New…** starts them again from the beginning.
- **Reposition…** changes the order in which new cards appear.
- **Find and Replace…** (Ctrl+Alt+F) changes text in the selected notes.
- **Find Duplicates…** lists notes with the same text in a field.
- **Export Selection…** saves the selected notes to a file.
- **Delete** (Ctrl+Backspace) deletes the notes with all their cards.

After each change you can choose **Undo**.

## Deck options

Open them with **Options** on a deck's page, or with O while you study. Choose **Save** when you are done, or press Ctrl+S. If you close the window without saving, Jade asks.

Options are kept in presets. Several decks can use the same preset, and changing it changes all of them. The top of the window says how many decks use it. To give one deck its own options, choose the button beside the preset's name and then **Clone Preset…**.

Every option has a short explanation, and the ⓘ beside it says more. Most people only need these:

![The top of Deck Options: the preset, the daily limits, and the settings for new cards.](images/deck-options.webp)

### Daily Limits

**New cards/day** is 20 at first. The highest limit is 9,999. Every new card brings several reviews in the next weeks, so start low. **Maximum reviews/day** is 200. If more are due, the rest wait.

**Limit applies to** decides who gets the limit: **Preset** for every deck with this preset, **This deck** for only this one, or **Today only** until tomorrow.

### New Cards and Lapses

**Steps for new cards** are the short waits while you learn a card. `1m 10m` means again after 1 minute, then after 10 minutes. After the last step the card becomes a review card, and the wait grows to days. **Steps after you forget a card** does the same for a card you forgot.

### The other sections

- **Display Order** decides which cards come first.
- **Smart scheduling (FSRS)** is explained [below](#fsrs-explained).
- **Burying** hides the other cards of a note until tomorrow, so one card doesn't give away the next.
- **Audio** and **Timers** are described under [Studying](#studying).
- **Easy Days** gives you fewer reviews on days you choose, for example Sunday.
- **Advanced** has the maximum interval and the settings of the classic scheduler.
- **Custom scheduling** holds a small program that can change the intervals. It applies to all your decks. Leave it empty unless you know you need it.

## FSRS explained

FSRS decides when you see a card again. Deck options call it **Smart scheduling (FSRS)**. In a new Jade collection it is on. A collection that used the older scheduling (SM-2) keeps it until you switch.

For each card it keeps three estimates:

- How hard the card is for you.
- How long you will remember it.
- How likely you are to remember it right now.

After a review that last number is close to 100%. Then it falls, quickly for a new card and slowly for one you know well. When it reaches the number you chose, the card is due.

### The number you choose

**How much you want to remember** is 90% at first. That means you will remember about nine out of ten cards when they come up. With a higher number you forget less, but you do many more reviews. The **Workload and retention** chart in the same section shows how many. For most subjects 90% is fine. Before an exam you can raise it for one deck with **Different retention for this deck**.

### Tuning

FSRS starts with settings that fit most people. When you have studied for some months, choose **Tune to My Reviews**. Jade then learns from your own answers and shows whether the new settings fit you better. Choose **Use These Settings**, then **Save**. If you haven't done enough reviews yet, Jade tells you.

**Update due dates to match** moves your existing cards to the new plan when you save. Many cards can become due at once, so leave it off unless you want that. Without it, each card changes over at its next review.

### Turning it on or off

Use **Use smart scheduling** in the deck options, or **FSRS** in **Settings > Advanced**. Both are the same switch, and it applies to all decks. Without FSRS, Jade uses the classic scheduler (SM-2).

After you turn it on, Jade works out its estimates for every card from your review history. With many cards this takes a while. A bar shows how far it is, with a **Cancel** button.

If you cancel, FSRS stays on, but some cards may not have estimates yet. You lose no cards and no reviews. Jade does the rest the next time you open it.

## Custom study and filtered decks

### Custom study

Use this when you want to study more than today's plan. Open a deck's page and choose **Custom Study…**.

- **Increase today's new card limit** and **Increase today's review card limit** give you more cards in this deck, today only.
- **Review forgotten cards** collects the ones you answered Again in the last days.
- **Review ahead** brings cards that are due in the next days. It is useful before a trip.
- **Preview new cards** shows cards you added recently.
- **Study by card state or tag** lets you pick, for example, all cards with the tag `exam`.

For the first two, choose **Change Limit**. The others have **Build and Study**: Jade makes a deck called "Custom Study Session" and starts it. The cards go back to their own decks when you are done.

### Filtered decks

A filtered deck borrows cards that match a search. Choose **File > New Filtered Deck…**, give it a name and a [search](#searching), and choose **Build**.

If you only want to look at the cards, turn off **Update the schedule from my answers in this deck**. Your answers then don't change when the cards come back.

On the deck's page, **Rebuild** collects the cards again and **Empty** sends them home. Deleting a filtered deck also sends them home, and no card is lost.

## Statistics and Insights

**Statistics** shows charts for one deck or the whole collection. A few are worth knowing:

- **Coming up** shows how many cards are due in the next days. Cards you missed count as today.
- **How often you remember** is the share of reviews where you didn't press Again. With FSRS it should be near the number you chose. If it is far below, tune FSRS.
- **Time of day** shows at which hours you remember best.

"Recently learned" cards come back within 21 days. "Well known" cards wait 21 days or more.

**Insights** is a second screen that compares your decks. It is off at first. Turn on **Show Insights** in **Settings > Appearance**, and it appears in the sidebar. Click a deck there to see the cards you keep forgetting and a map with one tile for each card. A number in grey comes from fewer than 20 reviews, so don't read much into it.

![The Statistics screen: today's summary, a bar chart of the cards coming up in the next month, and a calendar of the days studied.](images/statistics.webp)

**Card Info** (I while you study) shows the history of a single card.

## Backups and restoring

Jade backs up the open profile while you use it, at most every 30 minutes and only if something changed. It also makes one when you close it, if it is time for one. It keeps the last 12 daily, 10 weekly and 9 monthly backups. You can change these numbers in **Settings > Backups**.

To make one yourself, choose **File > Create Backup**.

These backups contain your cards and your review history. They do not contain your pictures and sounds, and they are on the same disk as your cards. So once in a while, make a full copy as well: choose **File > Export…**, pick **Collection package (.colpkg)**, leave **Include media** on, and save the file on a USB stick or another computer.

If automatic backups stop working, Jade says **Automatic backups aren't working**. It tells you whether to free some disk space or to run **Check Database**.

### Restoring a backup

1. Choose **File > Switch Profile…** and open **Backups**.
2. Find the day you want and choose **Restore…**.
3. Choose **Replace My Cards**.

What you did after that backup isn't in it. Jade first backs up the current state, so you can still go back. If a normal backup can't be made, Jade keeps a copy of the collection file and says so, with **Show in Folder**. Your pictures and sounds stay as they are.

If Jade had to correct something in the backup, it says how much, for example "2 invalid values were corrected while reading the file." You don't need to do anything.

## Check Database and damaged collections

If something looks odd, for example counts that can't be right, choose **File > Check Database**. It starts at once, repairs what it can and lists what it did. Before it changes anything, Jade makes a backup. If that isn't possible, it saves a copy of the collection file instead and shows where. If it can't save a copy either, it repairs nothing and tells you why, for example because the disk is full.

The same window has some tools for tidying up:

- **Check Media** finds pictures and sounds that no note uses, and notes whose files are missing.
- **Empty Cards** finds cards with nothing on the front.
- **Find Duplicates** and **Tags** do what their names say.

### If your profile can't be opened

A power cut or a failing disk can damage the file your cards are in. Jade then shows a page that says what is wrong, instead of your decks.

![The page that says a profile can't be opened, with the buttons Restore Backup, Try Again, Open Another Profile and Show Folder.](images/cant-be-opened.webp)

- If the collection file is damaged or missing, choose **Restore Backup…**, pick a day and choose **Restore…**. Jade asks once more. Of a damaged file it keeps a copy in the `backups` folder. What you did after that backup isn't in it.
- If the profile is already open, close the other Jade window or the program that uses it, then choose **Try Again**.
- If the profile was last used with a newer Jade, install the newer version. Don't restore a backup for this.
- If Jade can't read the folder, check that the disk is connected and has free space, then choose **Try Again**.

**Open Another Profile…** takes you to your other profiles. **Show Folder** opens the folder with the file.

If there is no backup, Jade leaves the file as it is. If you have a copy of your own, for example an exported `.colpkg`, choose **Open Another Profile…**, make a new profile, open it and import the file there.

If this happens again, check your disk.

### Going back to a copy that Jade kept

The copies are in the profile's `backups` folder, and their names start with `unrepaired-`. They are the collection file as it was, with its faults. You only need one if a repair or a restore made things worse. To put it back:

1. Close Jade.
2. Copy the whole profile folder somewhere safe.
3. In the profile folder, rename `collection.db` to `collection-old.db`. If there are files called `collection.db-wal`, `collection.db-shm` or `collection.db-journal`, move them out of the folder.
4. Copy the `unrepaired-` file that ends in `.db` into the profile folder and rename the copy to `collection.db`. If there is a file with the same name and `-wal` or `-journal` at the end, copy it too, and name it `collection.db-wal` or `collection.db-journal`.
5. Start Jade.

## Moving back to Anki

You can take everything back with you.

1. In Jade, choose **File > Export…**.
2. Pick **Collection package (.colpkg)** and leave **Include media** on.
3. Choose **Export…** and save the file.
4. In Anki, make a backup or a new profile, because the next step replaces the collection that is open there.
5. In Anki, choose **File > Import** and pick the file.

Your notes, cards, decks, note types, review history, due dates, deck options, pictures and sounds come along. Settings that only Jade has do nothing in Anki.

For a single deck, export a **Deck package (.apkg)** instead. Anki adds it to what you already have. If you give the deck to someone else, turn off **Include learning progress**.

If you have Anki from before version 2.1.50, turn on **Support older versions** when you export.

**Notes in plain text (.txt)** is for spreadsheets. It has no review history.

## Settings

Choose **Settings** at the bottom of the sidebar. Changes are saved at once. The ⓘ beside a setting explains it. Some that people look for:

- **Next day starts at** (Study) is the hour when tomorrow's cards appear. Set it later if you study past midnight.
- **Focus mode while studying** (Study) hides the sidebar and the toolbar buttons.
- **Card width** (Study) makes the card narrower or wider.
- **On launch, show** (General) opens **Today** or the **Last studied deck**.
- **Colour theme**, **Accent colour** and **Text size** (Appearance) change how Jade looks.
- **Reduce motion**, **Reduce transparency** and **Increase contrast** (Appearance) follow your system unless you change them.

To make everything in a window bigger, use **View > Zoom In** and **View > Zoom Out**. Jade doesn't remember the zoom after you close the window, so use **Text size** for a lasting change.

### Numbers

Jade shows the digits 0 to 9 everywhere. You can also type Arabic, Persian or Bengali digits wherever Jade asks for a number.

## Privacy

Jade itself sends nothing anywhere. It has no accounts, no ads and no tracking, and it never looks for updates. Your cards are in a folder on your computer.

While you write a note in the Add window, Jade keeps it in a file in your profile's folder. The file goes when you add or discard the note, and it is never part of a backup or an export.

Jade blocks pictures from websites on cards. If a deck uses one, its place stays empty. Otherwise the website could see when you study. Pictures saved in the deck show normally.

A link on a card opens your browser when you click it. From then on it is an ordinary web page, and it can see your visit like any other. A mail link asks before it opens your email app.

A shared deck can contain small programs (scripts), as in Anki. They can change how a card looks and works. Jade runs them in a sandbox, a closed box that keeps them away from your files and the rest of your collection. No sandbox is perfect, so only import decks from people you trust.

A web page can ask Jade to open one of your decks for studying, through a link that starts with `jade://`. It can't do anything else in Jade.

Jade uses the microphone only when you record something. The recordings stay on your computer.

### Uninstalling

When you uninstall Jade, your cards normally stay on the computer.

On Windows, the uninstaller of the `-setup.exe` version has a checkbox: "Also delete all my decks, media and backups. This can't be undone." It is off unless you turn it on. If you do, every profile is deleted, with its cards, pictures, sounds and backups. Export a **Collection package (.colpkg)** first if you may want your cards again.

The checkbox doesn't delete the copy that an older version left in its old folder. If you want that gone too, delete the folder yourself.

## Known limits in v1

### What Anki has and Jade doesn't

- Sync. To use Jade on two computers, export a collection package on one and import it on the other. That replaces what is there.
- Add-ons, or plugins of any kind.
- A phone app and a web version.
- Saving a search in Browse. Searches that came with your Anki collection are listed and work, but you can't rename or delete them.
- Auto advance, which turns the cards by itself.
- While you study: card info for the previous card, pausing a sound or jumping in it, a new due date or a reset for the current card, and copying a note. Due dates and resets are in Browse.
- Find and Replace over the whole collection without selecting. Press Ctrl+A in the list first.
- A preview in Browse while it shows **Notes**. Switch to **Cards**.
- Text alignment in the editor.
- Making pictures from old LaTeX code (`[latex]`). Pictures that Anki already made and saved in the deck show normally. MathJax formulas are not affected.
- Exporting cards as text. Jade exports notes as text.
- Other languages. Jade is in English only.

### Cards

- If a deck's script never ends, its card can freeze Jade. Close Jade, from the system's task manager if you have to, and start it again. Then find the card in Browse and suspend it.
- A card with many hundreds of formulas can hold up the window for several seconds.
- A video in a `[sound:…]` tag plays only its sound.
- Some decks set a colour for the text but not for the background. They can be hard to read with a dark theme. Use a light one for them.
- Links work in Study, on Insights cards and in card previews. In a preview in a window of its own (Add, Browse or Note Types), a mail link does nothing.

### Editing and Browse

- The editor shows a formula's code. To change a formula you already have, edit the field's HTML.
- An open Add window doesn't notice a new deck or note type. Choose **Add** again.
- If you change the same mask in two windows, you may get it twice.
- Browse forgets column widths, and it forgets which tags you folded.
- In Note Types, the preview shows your last saved version.
- If a custom scheduling script fails, the card gets its normal schedule and Jade says nothing.
- A new colour theme or text size reaches other open windows when you open them again.

### On Linux

- The first card with a sound can make Jade stop for about two seconds. After that, sounds start at once.
- On systems with WebKitGTK older than 2.54.5, for example Ubuntu 22.04 to 27.04, sounds over 16 MB are skipped, and players that a deck builds into its cards stay silent. Ordinary card sounds play.

### On Windows

- If you sign out or shut down while you are writing, Jade doesn't ask. Your note in the Add window comes back the next time you open it, except for the last second and the shapes of an image occlusion note. Other text you haven't saved is lost. Quit Jade first.
- There is no full screen command.
- Cards that speak can only use voices installed on your computer, not voices from the internet.
- While you write in a field, use Ctrl+Z. **Edit > Undo** in the **Menu** button takes back the last saved change instead.

### On macOS

- If you quit Jade from the Dock, sign out or shut down while you are writing, Jade doesn't ask. Your note in the Add window comes back the next time you open it, except for the last second and the shapes of an image occlusion note. Other text you haven't saved is lost. Quit with **Jade > Quit** first.

### What isn't tested by hand on macOS and Windows

The full test with the real app runs on Linux only. On macOS and Windows, Jade is built and the automatic tests run. These things haven't been tried by hand there:

- installing, and opening a deck by double-clicking it
- the menu shortcuts on a Mac
- recording with the microphone
- cards that speak with a computer voice
- dragging files into a field
- screen readers

If something there doesn't work, it is probably a fault in Jade and not something you did.

## Troubleshooting

**On Linux there is no sound, or the window goes blank at a card with a sound.** Install the GStreamer plugins listed in the [README](../README.md#sound-on-linux) and restart Jade. If only one card is silent, look for its file with **File > Check Media…**.

**The window is blank on Linux from the start.** This happens with some NVIDIA graphics cards. Start Jade with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

**macOS or Windows warns about the app.** Jade isn't signed. On macOS 14, right-click it and choose Open. On macOS 15 or newer, try to open it once, then go to System Settings > Privacy & Security and choose Open Anyway. On Windows, choose "More info", then "Run anyway".

**A profile won't open.** See [If your profile can't be opened](#if-your-profile-cant-be-opened).

**Jade says it couldn't move your data.** See [Coming from an older version of Jade](#coming-from-an-older-version-of-jade).

**An import fails.** Download or export the file again, because it may be incomplete. If it is a text file, save it as UTF-8. If Jade mentions **Merge note types**, turn that off. If Jade couldn't make a backup, run **File > Check Database** and check that the disk isn't full.

**A picture is missing on a card.** The deck may load it from a website, which Jade blocks. Save the picture and paste it into the note. If it was never on a website, run **File > Check Media…** to see whether the file is gone.

**A formula shows as code.** On a card it should look like a real formula. If you still see `\(` or `\[`, there is probably a mistake in it. In the editor, code is normal.

**A card says "The front of this card is blank."** Edit the note, or remove such cards with **File > Empty Cards…**.

**A search finds nothing.** If Jade says the search couldn't be understood, check the quotes, brackets and colons. Remember that `front:dog` finds only notes where Front is exactly "dog".

**The deck says Done for today, but there are more cards.** You reached today's limit. Raise it in the deck options, or use **Custom Study…**.

**Too many reviews piled up.** Set **New cards/day** to 0 for a while. Keep **Maximum reviews/day** at a number you can do, and study every day until the pile is gone.

**You deleted something by mistake.** Press Ctrl+Z at once. If it is too late for that, restore a backup.

**"Microphone access is off."** Allow the microphone for Jade in your system's privacy settings.

**"No voice is installed."** The card speaks a language your system has no voice for. Add one in the system settings.

**A screen says it couldn't open.** Choose **Try Again**. If it keeps happening, restart Jade, then run **File > Check Database**.

## Keyboard shortcuts

On a Mac, Ctrl is Cmd and Alt is Option, except where the table says otherwise. Single keys work when you aren't typing.

| Anywhere                       | Key                             |
| ------------------------------ | ------------------------------- |
| Command Palette                | Ctrl+K                          |
| Settings                       | Ctrl+,                          |
| Add Note                       | Ctrl+N                          |
| New Deck                       | Ctrl+Shift+N                    |
| New Filtered Deck              | Ctrl+Alt+N                      |
| Import                         | Ctrl+Shift+I                    |
| Export                         | Ctrl+E                          |
| Switch Profile                 | Ctrl+Shift+P                    |
| Undo                           | Ctrl+Z                          |
| Redo                           | Ctrl+Y (Mac: Cmd+Shift+Z)       |
| Find                           | Ctrl+F                          |
| Back, Forward                  | Ctrl+[ and Ctrl+]               |
| Today                          | Ctrl+Shift+H                    |
| Decks                          | Ctrl+Shift+J (Mac: Cmd+Shift+J) |
| Browse                         | Ctrl+B                          |
| Note Types                     | Ctrl+Shift+M                    |
| Statistics                     | Ctrl+Shift+S                    |
| Study Now                      | S                               |
| Show or hide the sidebar       | Ctrl+Alt+S (Mac: Cmd+Ctrl+S)    |
| Zoom In, Zoom Out, Actual Size | Ctrl+=, Ctrl+- and Ctrl+0       |

| Studying                   | Key              |
| -------------------------- | ---------------- |
| Show Answer, then Good     | Space or Enter   |
| Again, Hard, Good, Easy    | 1, 2, 3, 4       |
| Undo                       | Z or Ctrl+Z      |
| Edit Note                  | E                |
| Flag                       | Ctrl+1 to Ctrl+7 |
| Mark Note                  | *                |
| Bury Card, Bury Note       | - and =          |
| Suspend Card, Suspend Note | @ and !          |
| Card Info                  | I                |
| Replay Audio               | R or F5          |
| Record Own Voice           | V                |
| Deck Options               | O                |
| Delete Note                | Ctrl+Backspace   |

| Adding and editing           | Key                     |
| ---------------------------- | ----------------------- |
| Add                          | Ctrl+Enter              |
| Preview                      | Ctrl+P                  |
| Bold, Italic, Underline      | Ctrl+B, Ctrl+I, Ctrl+U  |
| Subscript, Superscript       | Ctrl+= and Ctrl+Shift+= |
| Clear Formatting             | Ctrl+R                  |
| Cloze Deletion               | Ctrl+Shift+C            |
| Cloze Deletion (Same Number) | Ctrl+Alt+Shift+C        |
| Edit HTML                    | Ctrl+Shift+X            |

| Browse                         | Key                               |
| ------------------------------ | --------------------------------- |
| Switch between Cards and Notes | Ctrl+Alt+T                        |
| Change Deck                    | Ctrl+D                            |
| Add Tags, Remove Tags          | Ctrl+Shift+A and Ctrl+Alt+Shift+A |
| Toggle Mark                    | Ctrl+Shift+K                      |
| Flag                           | Ctrl+1 to Ctrl+7                  |
| Toggle Suspend                 | Ctrl+J                            |
| Set Due Date                   | Ctrl+Shift+D                      |
| Find and Replace               | Ctrl+Alt+F                        |
| Delete                         | Ctrl+Backspace                    |
