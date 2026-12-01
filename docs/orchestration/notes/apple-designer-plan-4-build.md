# Build plan: prototype D into the real app (re-plan of P19.03–P19.10)

> **Plan change 3 (2026-12-01; approved, built in `7277a908`, seen and approved by the owner at 01:25Z: "its perfect"): a moodier Deep Jade.** Final values differ from the starting values below where the tests moved them (dark action `#00bdb8`/`#47dcd4`, light action `#00785a`, light red `#e5352b`, a pale page under Increase contrast); see the log of 01:17Z–01:23Z. You asked: "For the deep jade themes I want the greens to be bolder more striking dark and also the background to be darker in both light and dark mode of deep jade. It should be much more different and moodier than regular jade". You chose **"Sage (Recommended)"** for light mode. Only Deep Jade changes; Jade, Graphite and Paper stay exactly as they are. Everything below this box stands.
>
> ## In plain words
>
> - **Dark mode:** the page goes almost black, with green in it. The cards on top become a bolder, richer green, and the button colour a brighter, more striking jade. The glow gets a little stronger.
> - **Light mode:** the page goes from near-white to a clearly darker sage green-grey. Cards stay near-white, so they stand out more. Buttons become a bolder deep jade. The glow gets more colour.
> - **Text stays easy to read.** Today's light page is already at the limit: blue and red text on it measure 4.54 : 1, just over the 4.5 minimum. So on the darker page, Deep Jade gets its own slightly deeper coloured text (counts, red warnings, links). Jade keeps its own.
> - **You see it before it counts:** one picture sheet, current Deep Jade beside the new one, light and dark, on the app frame and the buttons. If it's not moody enough, say so and I push further.
>
> ## Starting values (the contrast tests decide; a value that fails moves to the nearest passing one, and each move is written down)
>
> | Token | Light now → new | Dark now → new |
> |---|---|---|
> | page `--bg-window` (= grouped, opaque sidebar) | `#edf3ee` → `#d5e2d8` | `#051a13` → `#03110c` |
> | tile `--bg-content` (= grouped row) | `#fbfcf8` → `#f8faf5` | `#0a2a1f` → `#06291c` (more saturated) |
> | `--bg-elevated` | `#ffffff` (stays) | `#0c2f23` → `#083223` |
> | translucent sidebar | the page at 0.82 | the page at 0.72 |
> | labels `--label` / `-2` / `-3` | `rgba(6,24,17,.94)` / `rgba(18,46,34,.88)` / `rgba(18,46,34,.84)` | unchanged |
> | `--control-border` | `rgba(16,52,38,.66)` | unchanged |
> | action colour `--system-glaukos-fill` / `-text` / `-on-fill` | `#006e50` / `#00513c` / `#ffffff` | `#1fc09a` / `#4fdcb8` / `#01140d` |
> | coloured text `--system-{blue,purple,pink,red,orange,yellow,green,graphite}-text` (Deep Jade light only) | `#0055b3`, `#7f39a3`, `#ad1d39`, `#ab2720`, `#804a00`, `#6b5500`, `#1a6a2f`, `#56565a` | unchanged |
> | tint jade / violet (`-olive` slot) / plum (`-gold` slot) | `#c9f2dc` / `#e6ddfb` / `#f3d8ef` (each still as bright as the page) | more saturated; opacity `0.14` → about `0.2`, as far as the tinted-page contrast test allows |
>
> Measured by hand before writing this (computation only): light page L 0.735 (today 0.883); every coloured text 4.99–7.00 : 1 on it; labels 7.1–12.1; control border 4.1; action fill 6.28 against white; the three light tints all at or above the page's brightness. Dark: labels 7.4–15.0 on the page, 6.4–12.4 on tiles; control border 3.4–3.6; action fill 8.2 against its text; action text 9.1 on tiles.
>
> ## Steps (on AW-PRIM, inside part b's scope; one commit, test first)
>
> 1. **Log first:** your words and choice, verbatim, in `notes/apple-designer-log.md`; copy this box into `notes/apple-designer-plan-4-build.md`.
> 2. **Tests first** (`app/src/design/tokens.test.ts`), seen red before the values move:
>    - **Changed by your new word (D4 rule, listed before/after in the report):** "Deep Jade dark is clearly green: page and tile are deep jade, not near-black" (green ≥ 24 on page, tile and elevated) becomes "Deep Jade dark: an almost-black green page under bold green tiles": the page is green-led (g ≥ 3r, g > b) and darker than today (luminance under 0.006); tile and elevated are green-led with green ≥ 36. The 2026-11-30 test came from "much deeper"; your 2026-12-01 words replace it.
>    - **New:** "Deep Jade is moodier than Jade": its page is at least 15 % darker than Jade's page in light (luminance) and darker than Jade's tile in dark; its action colour is more saturated than Jade's (OKLCH chroma).
>    - **Kept, and they decide the values:** every contrast test (all accents, normal and increased contrast), the tinted-page contrast test, "no tint colour darker than the page" (light), "the tint is jade, plum and violet", tile lighter than page, the accent-distance test (`design/accent-distance.ts`, `APART_MIN`), the progress ring's 3 : 1.
> 3. **Values** in `app/src/design/tokens.css`, the two `[data-theme="deep-jade"]` blocks only. Increased-contrast Deep Jade keeps the shared increased-contrast values (as today).
> 4. **Spec:** `docs/DESIGN_SYSTEM.md` §2.1, the Deep Jade paragraph: "almost-black green page, bold green tiles, a striking jade" in dark; "a sage page under near-white tiles, with its own deeper coloured text" in light.
> 5. **Checks:** `just check-fast` alone, exit code read; then "quiet please" to the master for 3 minutes; the frame (Today), buttons and form sections in current and new Deep Jade, light and dark, beside Jade; I look at every picture, then send you one sheet.
>
> ## Risks
>
> 1. **The bolder jade may sit too close to "Good" green** (the accent-distance test). The way out, as before: move toward teal, never toward green. If it can't be both bold and apart, I show you two options.
> 2. **Coloured text a shade deeper in Deep Jade light** (counts, red warnings, user accent colours). Needed to stay at 4.5 : 1 on the darker page; Jade is unaffected.
> 3. **Imported themes are not touched.** A user theme built for the old Deep Jade does not exist (themes are imported from files and set their own values).
> 4. **No new dependency, nothing in the start-up bundle beyond a few changed values.**
> 5. **Your earlier "much deeper" for dark is reversed on purpose:** the page goes near-black again, but this time the tiles carry the green, boldly, which is the difference from Jade's plain black and grey.

> **Plan change 2 (2026-11-30, for approval): the smoothness checks.** You asked: "Make sure that the animations and all dont compromise the overall user feel of the app like no jitters or nothing. Check for every parameter you can think of." This box adds checks. It changes no design. Everything below it stands.
>
> ## In plain words
>
> - "Smooth" becomes a list of things I measure, not a feeling I claim. Each has a number or a yes/no, a way to check it, and a step where it is checked.
> - Three kinds of check: **rules a test enforces on the code** (cheap, run on every change), **measurements in a test browser** (run with each screen step), and **measurements in the real app window on your laptop** (the only place feel is real).
> - If a number is missed, the motion gets simpler until it is met. Motion is never kept at the cost of smoothness.
> - Honest limit: tests catch jitter that can be counted (slow frames, jumps, late responses). Whether it *feels* right is still yours to judge at the check; I give you the numbers beside it.
>
> ## The parameters
>
> | # | What could feel wrong | The line | How it is checked | Where |
> |---|---|---|---|---|
> | 1 | Slow or uneven frames | Worst frame ≤ 34 ms, median ≤ 17 ms, in the real app window on the T480 | The frame probe (`design/frame-probe.ts`): a screen change, a card change, a reveal, a fast scroll of Today and of Browse | AW-MOTION builds the probe; every later screen step reads it |
> | 2 | The app answers late | Press feedback within one frame; answer → next card under 50 ms (exists); reveal under 50 ms; nothing waits for a motion to end | Existing perf mark for the card; new marks for reveal and for navigation start | AW-REF-c, AW-MOTION |
> | 3 | Things jump when data arrives | Layout shift under 0.05 with data delayed 300 ms; none at all after first paint on a warm screen | Playwright with the browser's own layout-shift counter, `?latency=300` | Each AW-REF step |
> | 4 | Motion that makes the page re-lay out | Only transform and opacity move. No animated height, width, margin, padding, top/left, shadow, blur or gradient | A new rule test over all source: no `transition-all`, no transition or animation on a layout property; the existing height transition in `Reviewer.tsx` goes | **Part c, now** |
> | 5 | Motion longer than promised | A card's fade ≤ 120 ms, a screen change ≤ 300 ms, a rare moment ≤ 400 ms, no start delay over 100 ms | Token test (exists since b6) + the rule test rejects a raw duration outside the tokens | Part c |
> | 6 | Motion you cannot interrupt | A second action never waits: a new navigation cancels the running one; answering during a fade works; hover out mid-fade is clean | Playwright: ten answers in one second lose none and leave nothing half-faded; navigate twice within 100 ms lands on the second | AW-REF-c, AW-MOTION |
> | 7 | Leftover or runaway motion | After a screen settles, no finite animation is still running; only spinners loop | Already true for the gallery (`waitUntilSettled`); add one assertion per reference screen | AW-REF |
> | 8 | Flashes | No white or wrong-colour flash at start, on opening a window, or on a theme change; no spinner for a load under 150 ms; the glow never pops in | First-paint colour test per theme (**finding to fix: first paint is black for every dark theme, so Deep Jade dark would flash black → green**); screenshot at first frame | Part c (first paint), AW-MOTION |
> | 9 | The glow costing frames | Scrolling over the glow costs no extra slow frames; the glow is painted once, not on every scroll | Frame probe with the glow on and off, in the real app window; the layer gets its own compositing layer only if the numbers ask for it | Part c (measure once the layer is in) |
> | 10 | Blur costing frames | The two blurred bars over the glow keep line 1; if not on a machine, blur switches off there | The probe decides (the fallback is already in the spec) | AW-MOTION |
> | 11 | Rings in the dark glow | No visible bands on your panel | Your eyes at the check; a screenshot cannot show it. Way out: weaker, or none in dark | AW-GATE |
> | 12 | Scroll jumps | Back returns to the old position with no visible jump; a new screen starts at the top; showing an answer never moves the question | Playwright: position before and after; question's position before and after reveal (to half a pixel) | AW-MOTION, AW-REF-c |
> | 13 | Focus jumps or lost keys | A key pressed right after a screen change acts on the new screen; focus lands once, where expected | First-key and nav specs, three runs, Chromium and WebKit | AW-MOTION |
> | 14 | Text shimmering while it moves | Text never scales; a rise ends on a whole pixel and leaves no transform behind; fonts are loaded before first paint, so nothing reflows | Rule test (no scale on text containers); font-ready check; the optical-size fix (done) | Part c |
> | 15 | Numbers and timers twitching | Every changing number is tabular in a reserved space; the undo chip appears and leaves without moving its neighbours | Layout-shift count while a countdown runs and while the chip comes and goes | AW-REF-c |
> | 16 | Hover that shoves things | Hover in at once, out in 120 ms, only where a pointer hovers; a lift is a transform, never a size change | Rule test + one Playwright check on a deck tile | AW-REF-a |
> | 17 | Resizing the window | No jump at any width; the sidebar folds without the content reflowing twice | Playwright sweeps the width from 600 to 1600 px and counts layout shifts not caused by the resize itself | AW-REF-a |
> | 18 | Long lists | Browse with 200,000 rows at 44 px scrolls at line 1; first page under 150 ms | Existing bench + the probe | AW-WORK (Browse) |
> | 19 | Slow machines | With the processor throttled 4×, every check above still passes or the app steps down a level by itself (shared element off → fade only → instant) | Playwright CPU throttle; the degrade ladder | AW-MOTION |
> | 20 | Reduce Motion | Nothing moves: a 150 ms crossfade only; the OS switch takes effect at once, without a restart | Existing tests + one live-toggle test | AW-MOTION |
> | 21 | Right-to-left | Motion and the glow mirror; nothing slides the wrong way | RTL spec on the three screens | AW-REF |
> | 22 | Start-up | First screen within its budget; nothing swaps after it appears (a saved setting arriving late must not change the screen or the sidebar under you) | Start-up marks (exist) + layout-shift count over the first second | AW-REF-a |
> | 23 | Two engines | Everything above holds in Chromium and in WebKit; line 1 is read in the real WebKitGTK window | WebKit project for nav and motion specs; the smoke tool | AW-MOTION |
>
> ## What I add to the build
>
> 1. **Now, in part c:** `design/motion-rules.test.ts`, a rule test over `app/src` (rows 4, 5, 14, 16). Written first; it will fail on today's `transition-[height]` in `Reviewer.tsx` and on anything else it finds, and I fix each or list it with a reason. Also the first-paint fix for Deep Jade (row 8).
> 2. **With each reference screen:** a small Playwright spec `e2e/smooth/<screen>.spec.ts` for the rows marked AW-REF. One helper counts layout shifts and long tasks; no fixed sleeps.
> 3. **In AW-MOTION:** the frame probe, the throttle run, the WebKit runs, and the real-window reading. If the master's smoke tool should carry the real-window reading, that is a request to the master (the tool is its file).
> 4. **In every step report:** a "Smoothness" table with the rows that step touched, the number measured, and where it was measured (test browser or real window). A row I could not measure is written as "not measured", never left out.
>
> **Order of giving way, if a line is missed:** shorten or drop the motion → simplify the surface (blur off, glow weaker) → instant. Reading tests and the 50 ms card budget never give way.
>
> **Cost:** about 150 lines for the rule test, about 80 lines per screen spec, no new dependency, nothing in the start-up bundle.
>
> **State when this box was written:** part b is committed. The glow layer and the three screens' transparent backgrounds are written and tested but **not committed yet** (the master's timing run was on); after approval I run the fast checks, commit, show you the glow, and then start with the rule test.

---

> **Work plan for AW-PRIM part b (2026-11-30, for approval).** It changes nothing in the approved plan below; it says how I split part b into tasks and what goes to helpers.
>
> ## Part b in plain words
>
> Part b is where the look starts to change: rounder corners, the black dark page, grey-green buttons, the faint glow, the Deep Jade colours, the new speeds. No screen layout changes yet.
>
> - **I do the colours and shapes myself.** That is the design, and every value has to pass the reading tests.
> - **Two helpers get two small, boxed jobs** that are logic, not design. They work in their own copies, I read every line before it goes in.
> - **Pictures are not re-made in part b.** Almost every picture changes here, and they are re-made once, at the end of the whole step (part f), as the plan says. In part b I prove things with tests and look at the screens myself.
> - Part a is done and proven (`a58f0951`).
>
> ## Tasks, in order
>
> | # | Task | Who | Files | Test written first | Ends with |
> |---|---|---|---|---|---|
> | b0 | Read in full what part b edits | me | `tokens.test.ts`, `motion.ts`, `motion.test.ts`, `themes.ts`, `themes.test.tsx`, `ThemeProvider.tsx`, `resolve.ts`, `color.ts`, `oklab.ts`, `ColorPicker.tsx`, `AppearancePanel.tsx`, `check/colors.cjs` | — | A finding that changes the plan comes back to you first |
> | b1 | Shape and size flips: `--r-sm` 8, `--r-xl` 28, new `--r-tall` 22 (`rounded-tall`), table rows 44 / 32, macOS body split removed | me | `tokens.css`, `theme.css`, `tokens.test.ts` | The two D4 tests moved to the new values (listed before/after); `--r-tall` and its utility | `tokens.test.ts` green |
> | b2 | Jade surfaces: dark page `#000000`, tile `#1d1d1f`, grouped, sidebar, first paint; Graphite and Paper retuned (tile lighter than page) | me | `tokens.css`, `tokens.test.ts` | The dark-sidebar D4 test moved; a new test "tile is lighter than the page in every built-in theme, both schemes" | Every existing contrast test green in all themes |
> | b3 | Glaukos action colour: the triple in light, dark and both increased-contrast looks; `:root` default; `[data-accent="glaukos"]` | me | `tokens.css`, `tokens.test.ts`, `theme/preferences.ts` (the id only) | The accent tests run over nine accents; Glaukos is the default | Contrast tests green; a failing value moved to the nearest passing one and recorded |
> | b4 | Page tint tokens (`--tint-*`, `--tint-opacity`, `--tint-image`, utility `bg-page-tint`); off under increased contrast and in Graphite and Paper | me | `tokens.css`, `theme.css`, `tokens.test.ts` | New: label, label-2, label-3, the count colours and the link colour pass 4.5:1 on the page mixed with each tint colour at its strength | Green in Jade light and dark. (The layer itself is drawn in part c) |
> | b5 | Deep Jade: theme id `deep-jade`, its light and dark token blocks, `THEMEABLE_TOKENS` + Glaukos triple + tint tokens | me | `tokens.css`, `theme/themes.ts`, `tokens.test.ts`, `themes.test.tsx` | The built-in theme test and every contrast test run over `deep-jade` (they do once it is in the list); a pre-change user theme file still loads (the master's ask) | Green; the starting values from plan change 1 moved where a test demanded, each move recorded |
> | b6 | Motion tokens: card 100 ms, land 160, enter 240, moment 400, stagger 30 ms, rise 8 px (no answer-rise: the reveal only fades) | me | `tokens.css`, `motion.ts`, `motion.test.ts` | CSS and `motion.ts` stay in sync (the existing sync test, extended) | Green |
> | b7 | Spec corrections in `DESIGN_SYSTEM.md`: Jade as the name, the two themes, focus-ring and tracking lines, "fades, does not move", end-screen wording, the "proposed" marks removed | me | `docs/DESIGN_SYSTEM.md` | — | No line contradicts the answers file |
> | **h1** | **Helper 1: the "stays apart" test.** Turn my prototype script's method (distance between two colours, also for red-green colour-blind eyes) into a real test: the action colour must sit at least as far from the four answer colours and three count colours as a threshold I set from Glaukos's own score | sub-agent (Opus, high) | new `design/accent-distance.ts` + `.test.ts`; reads tokens through the existing `token-cascade.ts` and `oklab.ts`; nothing else | Red first against a known-bad colour (the gold from AW-EXPLORE must fail), green for today's values | I read the diff; I then point it at Glaukos (b3) and Deep Jade (b5) |
> | **h2** | **Helper 2: the saved-Blue move.** Storage key v1 → v2: a saved Blue becomes Glaukos once; other colours stay; a Blue picked afterwards stays. Plus the Glaukos entry in the Settings colour picker and its name string | sub-agent (Opus, high) | `theme/storage.ts`, `theme/preferences.ts` (default + list), `ColorPicker.tsx`, `features/settings/strings.ts`, `i18n/locales/en/settings.json`, their tests | Five tests red first: blue moves once; purple stays; a later Blue stays; corrupt v1 falls back to defaults; no v1 means defaults | I read the diff; it merges into my branch after b3 exists |
>
> **Order and what runs together:** b0 → b1 → b2 → b3, with **h1 starting at once** (it needs nothing of mine) and **h2 starting after b3's commit** (it needs the Glaukos name to exist). Then b4 → b5 (uses h1's test) → b6 → b7. At most two helpers at a time, none while the master runs a timed or picture check. I ask the master before adding the two work copies.
>
> **Each helper's brief carries:** the one task; its own work copy and branch `agent/apple-designer/AW-PRIM-h1` / `-h2` from my branch head; the exact files it may touch; `DESIGN_SYSTEM.md` §2.1; three skills as its first tool calls (`tdd`, `ponytail`, `verification-before-completion`); the test that ends it; Opus at high effort; never touch a picture; every Hard rule; no literal product name; the commit trailer; plan first, then build after my OK.
>
> **Why only two helper jobs:** the rest of part b is one file (`tokens.css`) edited value by value against the same tests. Two people in that file would collide, and the values are design decisions. Bigger helper work comes in parts d and e (inputs, tables, overlays), one primitive each.
>
> ## How I check part b (no picture re-make)
>
> - After each task: its tests, then `just check-fast`, then a commit. One task, one commit.
> - **Start-up size after b3, b4 and b5** (`vite build` + the budget script): 16,894 B of room now. If Deep Jade does not fit, I stop and tell you; it would then load only when chosen.
> - **By eye, at the end of part b:** a scratch script takes Today, deck, Study, the Type page and Settings in Jade light, Jade dark, Deep Jade light, Deep Jade dark (16–20 pictures, not saved as baselines). I look at every one and show you one sheet. Screens will look half-new: new colours and corners in old layouts. That is expected until parts c–f.
> - `gallery.visual` is **expected to fail** on most pictures from b1 on. I do not run it or update it until part f. The master knows.
> - Part b's report section lists every moved test before/after and every value that the tests pushed away from its starting value.
>
> ## Risks for part b
>
> 1. **The half-new look sits on my branch for a while.** Nothing reaches `main` before part f.
> 2. **A colour that cannot pass.** If Deep Jade's green cannot stay apart from "Good" even toward teal, I bring you two options with pictures and do not ship a failing one.
> 3. **The colour-blind maths in my prototype script was written from memory.** Helper 1 must take the matrices from a named published source in its plan and say which; if it cannot without the network, the test uses normal-vision distance only and says so, and the colour-blind figures stay a prototype measurement.
> 4. **`main` moves under me** (11 commits since I branched; the paged Browse batch is next). I merge `main` in after part b, before part c.

---

> **Plan change 1 (2026-11-30, for approval): two named themes, "Jade" and "Deep Jade".** Everything below this box is the plan you approved at 10:58Z and stands, with the small corrections listed at the end of the box. Only this box is new.
>
> ## Plan change 1 in plain words
>
> - The look you approved (white and black, grey-green buttons, faint glow) stays exactly as it is. It gets a name: **Jade**. With your light/dark setting it reads **Jade Light** and **Jade Dark**.
> - I add a second look, **Deep Jade**: the whole app sits in deep jade green. In dark it is near-black with green in it, with dark green tiles. In light it is a pale jade paper with deep green ink. It reads **Deep Jade Light** and **Deep Jade Dark**.
> - You choose between them in Settings › Appearance. Jade stays the look a new user gets.
> - You see Deep Jade on the three real screens at the same check as everything else, light and dark. If the colours are not what you meant, I change them there.
>
> **One thing I found:** the app already has two extra looks, Graphite and Paper, but **no way to pick them** in Settings. The new picker shows all four: Jade, Deep Jade, Graphite, Paper.
>
> ## What "deep jade" is built from
>
> Jade is two stones. Nephrite runs from deep spinach green to near-black; jadeite's prized "imperial" green is bright (about `#00A86B`). A whole app in the bright green would glare and would swallow the green that means "Good" and "to review". So the surfaces take **nephrite**: very dark, low in colour, green in hue. The one bright note, the action colour, takes a **deepened imperial green** pulled toward teal so it stays apart from the "Good" green.
>
> Its companions, from the way jade has been set for centuries:
> - **Gold** (jade is mounted in gold): the warm note in the glow, as in Jade.
> - **Cinnabar red** (carved lacquer beside jade, and green's opposite on the colour wheel): already the app's "Again" and danger red, so nothing is added; it simply reads well against the green.
> - **Ivory** in the light look: the tile colour, a warm white against the pale green page.
>
> ## Values (starting values; the contrast tests decide, a failing value moves to the nearest passing one)
>
> | Token | Deep Jade Light | Deep Jade Dark |
> |---|---|---|
> | `--bg-window` (page) | `#eaf1ec` | `#030605` |
> | `--bg-content` (tile) | `#fbfcf8` | `#0c1612` |
> | `--bg-elevated` | `#ffffff` | `#13211b` |
> | `--bg-grouped` / `-row` | `#eaf1ec` / `#fbfcf8` | `#030605` / `#0c1612` |
> | `--bg-sidebar-opaque` / `-translucent` | `#eaf1ec` / `rgba(234,241,236,.82)` | `#030605` / `rgba(3,6,5,.72)` |
> | `--fill-1` / `-2` / `-3` | `rgba(60,100,82,.20/.15/.11)` | `rgba(110,150,132,.34/.28/.20)` |
> | `--label` | `rgba(8,28,20,.92)` | `rgba(238,248,242,.92)` |
> | `--label-2` / `-3` | `rgba(24,56,42,.86)` / `rgba(24,56,42,.80)` | `rgba(206,228,216,.76)` / `rgba(206,228,216,.70)` |
> | `--label-disabled` | `rgba(24,56,42,.36)` | `rgba(206,228,216,.30)` |
> | `--separator` / `-opaque` | `rgba(20,70,50,.16)` / `#cfdcd3` | `rgba(70,104,88,.55)` / `#24352d` |
> | `--control-border` / `--control-knob` | `rgba(20,60,44,.62)` / `#ffffff` | `rgba(206,228,216,.44)` / `#e6efe9` |
> | Action colour: `--system-glaukos-fill` / `-on-fill` / `-text` | `#0b6b52` / `#ffffff` / `#085a45` | `#3fbf99` / `#02160f` / `#62d4b0` |
> | "Good", "to review", success: `--system-green`, `-text`, `-fill` | nudged toward yellow-green only as far as the distance test needs (start: unchanged) | same |
> | `--tint-glaukos` / `-olive` / `-gold` | `#d5f5e6` / `#e6f3cf` / `#fbf0d2` | `#1f8f6f` / `#4d7a3a` / `#c9a545` |
> | `--tint-opacity` | `0.5` | `0.14` |
>
> Rules it keeps: tiles lighter than the page in light and in dark; black at heart in dark (page `#030605` is 1 % from black); text contrast tested on every surface and at the tint's worst point; the action colour measured against the answer and count colours in normal, protan and deutan vision with the AW-EXPLORE method (`check/colors.cjs`), and it must score at least what Glaukos scores in Jade. If green-on-green cannot pass that, the action colour moves further toward teal and I tell you at the check; "Good" never loses its green.
>
> ## How it is built
>
> - **Theme ids:** `default` stays the id of the approved look (stored preferences keep working); its shown name becomes the app's name. New built-in id `deep-jade`. `BUILT_IN_THEME_IDS` becomes `default`, `deep-jade`, `graphite`, `paper` (`design/theme/themes.ts`).
> - **Tokens** (`tokens.css`): `[data-theme="deep-jade"].theme-light` and `.theme-dark` blocks beside Graphite and Paper. `THEMEABLE_TOKENS` gains the Glaukos triple and the four tint tokens, so a theme (built-in or imported) may set its own action colour and glow. Graphite and Paper keep `--tint-opacity: 0`.
> - **Names** (i18n `settings`): the theme names are "{appName}" and "Deep {appName}", never a literal (BRAND-JADE's lock test); with the scheme they are composed as "{theme} Light" / "{theme} Dark" by one string each, so a translator can reorder them.
> - **Picker** (`features/settings/AppearancePanel.tsx`): one new row "Theme" above "Appearance" (System / Light / Dark), a `Select` listing the four built-ins and any imported theme; the row's value text shows the composed name ("Deep Jade Dark"). Uses the existing `setPreferences({ theme })`.
> - **Gallery:** `GalleryParams.palette` accepts `deep-jade` (it reads `BUILT_IN_THEME_IDS` already).
> - **Tests first:** the built-in theme test in `tokens.test.ts` runs over `deep-jade` by its `it.each`; every existing contrast test runs over it once it is in the list; new: the distance test for the action colour in both themes; the picker sets and restores the theme; the composed names.
> - **Pictures:** the three reference screens and the Type page in Deep Jade, light and dark, as new baselines (about 16), added in AW-REF as each screen lands. Not the whole gallery twice.
>
> ## Where it goes in the steps
>
> | Step | Addition |
> |---|---|
> | AW-PRIM part b | The `deep-jade` token blocks, the themeable-token additions, the theme id, its tests, the distance test |
> | AW-PRIM part d | The Theme row in Settings › Appearance (me) and its strings |
> | AW-REF a–c | Deep Jade baselines of each reference screen, light and dark |
> | AW-GATE | One more question: is Deep Jade the deep jade you meant? Contact sheet shows Jade and Deep Jade side by side |
> | `DESIGN_SYSTEM.md` §2.1 | Both themes named and described; in AW-PRIM's docs commit |
>
> **Risks added:** (1) green action colour beside green "Good": handled by the distance test, with teal as the way out. (2) A tinted page lowers the contrast of the coloured count text, which passes by a thin margin on plain white today; the light page may have to be paler than `#eaf1ec`. (3) More pictures to keep stable (about 16). (4) Startup size: one more theme block of CSS, about 1 KB before compression, out of 19,906 B of room; G7 decides. (5) The master is told: `themes.ts` and `AppearancePanel.tsx` are my paths; nothing of its queue touches them now.
>
> **Corrections to the approved text below, already agreed today:** the reveal fades and does not lift (no `--motion-rise-answer`; plan §4, §7 risk 1); CARDFRAME-REVEAL and CCR-STUDY-SUMMARY part a arrive with BATCH-19, which is AW-PRIM's base; the end screen's headline counts distinct cards and its fact tile reads "remembered of answered answers", time is "studying"; the product name users read is Jade (`{appName}` in every string), Athena stays internal; baselines are 417.

---

## In plain words

You picked D. This plan builds it in the real app, in this order:

1. **The parts** (buttons, tiles, colours, letter sizes, the faint glow). Every screen changes a little at once here.
2. **Three screens done properly:** Today, the deck page, Study with its end screen. Plus a real **Decks page**, because Today's tiles cannot rename, drag or delete.
3. **The screen-to-screen movement.**
4. **You look at it on your laptop** and say yes or no. This waits until the streak and the end-of-session numbers are really there.
5. **All other screens**, then the clean-up.

Three things you should know before you say yes:

- **Between step 1 and the end, the app looks half-new.** New buttons and sizes arrive everywhere at once; each screen's layout follows in its own step. It works the whole time.
- **One small part of D I cannot build inside my folders:** the answer "fading in" happens inside the card's sandbox. I ask the master for that piece. Until it lands, showing the answer has no fade of its own.
- **I stop once, right before the first code change,** so you can set the effort.

Your three answers from today are in §2. Nothing else is open.

---

## Context

AW has begun: AW-SPEC (P19.01), AW-TOKENS (P19.02) and AW-EXPLORE (P19.11) are merged; A-APPLE-WEB-3 on `main` records prototype D, whisper glow and the Glaukos action colour. No file under `app/` has the new look. Plans 1–3 (`docs/orchestration/notes/apple-designer-plan-{1-aw,2-change,3-mix}.md`) are approved; this plan replaces plan 1's §3 (steps) and amends its §4–§5 (tokens, motion) with what D and today's reading changed. Where this plan is silent, plan 1 §4–§5 holds.

## 1. What I read, and where the sources no longer match the code

**Read in full this session:** `CLAUDE.md`, `APPLE_WEB_HANDOFF.md`, `APPLE_DESIGNER_HANDOFF.md`, `SUBAGENT_PROTOCOL.md`, `notes/apple-designer.md`, the log's "Open items", plans 1 and 3, `reports/AW-EXPLORE.md`, `docs/DESIGN_SYSTEM.md`, `tokens.css`, `theme.css`, `global.css`, `fonts.css`, `AppFrame.tsx`, `screens.tsx`, `navigation.ts`, `type-ahead.ts`, `TodayScreen.tsx`, `DeckList.tsx`, `DeckOverview.tsx`, `Reviewer.tsx`, `StudyScreen.tsx`, `study/format.ts`, `study/strings.ts`, `home/strings.ts`, primitives `Button`, `IconButton`, `Badge`, `EmptyState`, `Skeleton`, `Kbd`, `Progress`, `Toolbar`, `SegmentedControl`, `theme/preferences.ts`, `theme/storage.ts`, `dev-gallery/params.ts`, `e2e/gallery-helpers.ts` (first 200 lines). On `origin/main`: A-APPLE-WEB-3, ORCHESTRATION §12, RISKS R19/R26/R31/R33. Pictures viewed: `today-light`, `deck-overview-light`, `study-reviewer-answer-light`, `study-reviewer-done-dark`, `sheet-d.png`.

**Not read in full (said plainly):** `Sidebar.tsx` and `Table.tsx` (style constants only), the input and overlay primitives, `motion.ts`/`presence.ts` (exports only), `tokens.test.ts` (the pinned tests only), `session.ts`, `ReviewerActions.tsx`, `ReviewerModes.tsx`, the gallery sections, plan 2, reports AW-SPEC/AW-TOKENS, and the other 408 baseline pictures. Each is read at the start of the part that edits it; a finding that changes this plan comes back to you as a plan change.

| Source says | Code says (`origin/main` `ecead44`) | Effect |
|---|---|---|
| Spec §5.1a: the tree "moves to Decks" | `decks` is a **placeholder** in `screens.tsx`; Today's `DeckList` is the only place decks are managed | A real Decks screen is new scope in AW-REF (owner: yes) |
| Spec §2.1: "a user who chose another accent keeps it" | `storage.ts` saves the whole preferences object, so "blue" is stored for anyone who changed any look setting | One migration (owner: move saved Blue once) |
| Spec §5.3: line 2 of an answer button is "in the core's own words" | The interval label is built in React (`study/format.ts`, mirroring Anki's `answer_button_time_collapsible`) from core's seconds | The long wording is new i18n strings and a second formatter in the same file; the short one and its tests stay |
| Spec §5.3: "the answer section fades in within 120 ms and rises 4 px" | The answer is drawn inside the sandboxed card frame (`app/src/card-frame/`, not my path) | A request to the master (§7, risk 1) |
| Spec §2.5 / Hard rule: transform and opacity only | `Reviewer.tsx:301` animates the card tile's **height** today | §7, disagreement 1 |
| Spec §2.1 `--focus-ring`: `--accent` at 50 % | `tokens.css:254`: `--accent-text` at 85 % (100 % under increased contrast) | The file is right (the spec says so); the spec line is corrected in AW-PRIM |
| Spec §2.2 tracking: 0 at `section-title` and above | `tokens.css`: −0.005em / −0.01em / −0.01em (tuned in AW-TOKENS) | The file is right; the spec line is corrected |
| Notes: `sheetOpen` in Study is a contract (CARDINFO-BROWSE) | Not on `main` yet: branch `agent/ui-study/CARDINFO-BROWSE`; BATCH-17 is PR #16, open | AW-PRIM branches only after BATCH-17 and BATCH-18 are on `main` |
| Brief §3 counts | Recounted: `text-footnote` 141 in 70 files, `text-subheadline` 38/30, `shadow-raised` 23/19, `border-separator` 74/59; new tokens used in 1 file (the Type gallery page) | Same picture |
| Baselines "400" | 413 pictures | — |
| — | The gallery runs with `platform="linux"` | The R31 rule is live in the Chromium baselines, so "zero differences" is a real check of it |

## 2. wobbblefoot's answers

**D1–D10 (A-APPLE-WEB):** D1 app-wide · D2 one kind of screen, 17 px, 44 px rows; Browse compact opt-in; no big title on tool screens · D3 black page, `#1d1d1f` tiles · D4 tests pinning a superseded look may move, each listed before/after · D5 my sub-agents: Opus, high · D6 owner gate after three screens · D7 screen-reader walkthrough waits · D8 WebKit CI for nav and motion specs · D9 the extra skill only after I read all of it · D10 `app/src/design/`, `app/src/app-frame/`, `app/src/features/*`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, my reports/notes/handoffs · I regenerate baselines, the master verifies.

**A-APPLE-WEB-2/-3:** Apple is the floor plus designed delight; flows may change, each shown first; scheduling and Anki compatibility never touched; D is the design; whisper; Glaukos; flow changes: Study on every deck tile, undo offered 5 s, "Keep going". Answer 4: named specs locally, full suites in CI; for AW-PRIM "run the full suite once before merge so the three-run stability check is done on the whole picture."

**Today (2026-11-30), chosen options:**

| Question | Answer | Consequence |
|---|---|---|
| What Today shows | "Due decks, max eight (Recommended)" | Tiles only for top-level decks with cards due, at most eight; one line names the rest and links to Decks; a real Decks page holds the tree. The "proposed" marks leave spec §5.1/§5.1a |
| A saved Blue | "Move to grey-green once (Recommended)" | One migration on first start; Blue stays in the picker; other accents untouched |
| When you check the three screens | "When complete (Recommended)" | AW-GATE waits for CCR-STUDY-SUMMARY; the master is asked to dispatch it at once |

**The changed-flow test rule, named before its first use** (your words in A-APPLE-WEB-2: "You two approve them"): a test that describes a flow you approved to change is rewritten by me and approved by the master as second approver. Nothing is skipped, deleted or weakened; each is listed before and after in the step report. §5 lists them.

## 3. The steps

Every step: branch `agent/apple-designer/<STEP>` from `origin/main`; skills loaded first (`apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`, plus the step's own); tests written red first; `just check-fast` before each commit; quick gate and G7 before the report; contact sheet (light and dark, 1280 × 800); the master's review; merge by ORCHESTRATION §12 (MERGE-LOCK → merge `main` in → G6 visual with every changed image viewed, G7, `check-fast`, named specs → PR, `linux` job green → local `git merge --no-ff`, author read back, plain push → watch main's run → MERGED, MERGE-UNLOCK). I tell the master before any Playwright run, debug build or `opsz.mjs` run. `gallery.visual` runs with 2 workers.

| Step | Who | Files | Tests first | Ends with |
|---|---|---|---|---|
| **AW-PRIM (P19.03a–f)**, one batch, six stacked parts | me; sub-agents for parts d–e | below | below | Walker green on primitive sections; D4 tests listed; baselines regenerated once; under the lock: entire Playwright suite once with `PW_VISUAL=1`, two more no-update `gallery.visual` runs (three passes), `gallery.a11y`, G7 |
| **AW-REF-a (P19.04a)** Today + Decks | me | `features/home/`, new `features/decks/`, `app-frame/screens.tsx` (+`lazy-modules.spec.ts` list), i18n `home`, new `decks` | §5; walker sections `today*`, `decks*` added to `MIGRATED` (red) | Handoff §9 checks 3 and 6 on these screens; `break-ui` pass on the real screen |
| **AW-REF-b (P19.04b)** Deck page | me | `features/deck/`, i18n `deck` | §5; `deck*` into `MIGRATED` | Same |
| **AW-REF-c (P19.04c)** Study + end | me | `features/study/`, i18n `study` | §5; `study*` into `MIGRATED`; keep green: `ReviewerAnswerMenu.test.tsx`, `actions.test.ts`, `StudyScreen.test.tsx` (actions, Card Info focus return and Edit, key guard), `StudyScreen.pending-sheet.test.tsx`, `card-info*.test.tsx` | Same; answer → next card under 50 ms unchanged |
| **AW-MOTION (P19.06)** | me | `app-frame/` (`screen-transition.ts`, `ScreenReady.tsx`, `scroll-memory.ts`, `navigation.ts`, `screens.tsx`, `AppFrame.tsx`), `design/frame-probe.ts`, `theme.css`, `dev-gallery/MotionLab.tsx`, `e2e/nav/*.spec.ts` | Checks 4, 5, 7 as failing specs | Checks 4, 5, 7, 8; nav and first-key specs 3× in Chromium and WebKit locally; request to the master for the `webkit` CI project (D8) |
| **AW-GATE (P19.05)** | you, me | — | — | Your yes on the three screens, complete with the core values; four questions of handoff §10 plus: rings in the dark glow on your panel? does the motion feel fast and fluid? |
| **AW-READ (P19.07)** | one Opus sub-agent per screen; I review | Stats · Insights · Onboarding (+gallery entries of the slides) · Card info · Custom study | Sections into `MIGRATED` first; a short flow review per screen to you before building | Check 3; own baselines |
| **AW-WORK (P19.08)** | same | Browse · Add/Edit/Occlusion · Note types · Deck options · Settings/Profiles · Import/Export/Maintenance | Same | Same; Browse 60 fps and first page; Deck options and Insights mount time measured in a production build |
| **AW-REST (P19.09)** | sub-agents; I review | Palette, About, sync dialogs, profiles sheet, `features/sync/`, `features/plugins/`, the HELP-SHORTCUTS overlay | Same | Same; the two allowlist lines in `handlers-coverage.test.ts` removed (my grant) |
| **AW-CLEAN (P19.10)** | me | Old type tokens/utilities, `--shadow-1`, `shadow-raised` deleted; retired-utility test; walker over every section + `xlarge` pass | Check 2 red first | Checks 1, 2, 3, 9; final baselines |

**Order:** AW-PRIM → AW-REF-a → -b → -c → AW-MOTION (while the core values land) → AW-GATE → AW-READ, AW-WORK, AW-REST (two sub-agents at a time, none while the master runs G6) → AW-CLEAN → P15.04b, P15.06.

**AW-PRIM parts**

- **a. Optical size (R31), alone, before any value flip.** Measure first, in Chromium and in the real webview: whether `font-variation-settings: "opsz" clamp(14, calc(17 * var(--text-scale)), 32)` is accepted, and whether the two fluid titles can yield a number; only if not, those two are fixed at 32. Then: a unitless `--type-<token>-opsz` per type token, old and new (18), in `tokens.css`; in `theme.css` one rule per type utility under `:where(.platform-win, .platform-linux)` setting `font-variation-settings: "opsz" var(…)`; never `.platform-mac`, never a universal selector, never on `html`. Checks: `gallery.visual` on this commit alone with zero differences; `node tools/smoke/opsz.mjs --expect-applied` green.
- **b. Flips** (§4): radii, `--r-tall`, dark surfaces, sidebar colours, theme retune, first-paint colour, table rows, macOS body split removed; the Glaukos accent, the migration, the page-tint tokens; motion tokens; the three D4 `tokens.test.ts` tests moved; spec corrections (§1) and the "proposed" marks removed.
- **c. Tile, Button, IconButton, SegmentedControl, ProgressRing** (two half rings turned by transform; value arc `--success`); the tint layer in `AppFrame` and `SecondaryWindow`; the `<main>` wrapper and every screen root lose their own page fill so the tint shows.
- **d. Chrome and inputs:** Sidebar (`size`: chrome 32 px / list 44 px; icons `--label-2`), Toolbar, frame title, EmptyState, Skeleton (me); TextField, Field, SearchField, TagInput, Select, Combobox, Stepper, Slider, Checkbox, Radio, Toggle, Tabs, Disclosure, grouped form (sub-agents).
- **e. Data and overlays** (sub-agents): Table, Badge/CountPill, Kbd, ProgressBar, Toast, Dialog, sheet, Menu, Popover, Tooltip, `design/charts/`, `design/insights/` text.
- **f. Close** (me): the gallery walker on `galleryWalker` with a `MIGRATED` list and a `textSize` key in `GalleryParams`; fixes for any reflow, i18n-layout or axe failure the larger primitives cause on screens not yet moved; baselines; contact sheet. If `openSection` changes, its zero-difference run comes before the baselines move.

**Sub-agent brief (every one):** the one task · worktree and branch from the named base · allowed paths · `DESIGN_SYSTEM.md` sections · two or three skills as its first tool calls · the check that ends it · Opus, high · never update baselines, list them · every Hard rule · the commit trailer. I read each diff before it enters my report. I ask the master before adding a worktree.

## 4. Token design (changes against today's `tokens.css`; names stay unless marked new)

**Type.** The eight new tokens are in the file since AW-TOKENS and stay as tuned. Old → new, moved by hand per screen: `large-title` → `screen-title` (`section-title` on a tool screen or window) · `title-1` → `section-title` · `title-2` → `tile-title` · `title-3`, `headline` → `reading` semibold (`ui` semibold in chrome) · `body` → `reading` (`ui` in chrome and control labels) · `callout` → `ui` · `subheadline` → `ui` (label, header) or `fine` (hint, overline) · `footnote` → `ui` if needed to operate, else `fine` · `numeral-xl` → `display`. New: `--type-<token>-opsz` = the token's px × `--text-scale`, clamped to 14–32, unitless.

**Coexistence until AW-CLEAN.** Old `--type-*` and `text-*` stay beside the new; no name is reused; a screen moves in one step and its sections join `MIGRATED`. Radius and colour tokens keep their names and flip once, in part b. `html` keeps 14 px (macOS loses its 13 px) and points at `--type-ui-size` at AW-CLEAN, so `rem` widths never move. `--shadow-1`/`shadow-raised` lose uses step by step.

| Token | Today | New |
|---|---|---|
| `--r-sm` / `--r-xl` | 6 / 20 | 8 / 28 |
| `--r-tall` (new, `rounded-tall`) | — | 22 |
| `--r-xs` / `--r-md` / `--r-lg` / `--r-full` | 4 / 10 / 14 / 9999 | unchanged |
| `--table-row-regular` / `-compact` | 28 / 22 | 44 / 32 |
| `--type-body-base` on macOS | 13 / 18 | 14 / 20 (rule deleted) |
| `--bg-window` dark | `#1c1c1e` | `#000000` |
| `--bg-content` dark | `#232325` | `#1d1d1f` |
| `--bg-grouped` / `-row` light | `#f2f2f7` / `#ffffff` | `#f5f5f7` / `#ffffff` |
| `--bg-grouped` / `-row` dark | `#1c1c1e` / `#2c2c2e` | `#000000` / `#1d1d1f` |
| `--bg-sidebar-opaque` light / dark | `#f6f6f8` / `#1e1e20` | `#f5f5f7` / `#000000` |
| `--bg-sidebar-translucent` light / dark | `rgba(246,246,248,.8)` / `rgba(30,30,32,.7)` | `rgba(245,245,247,.8)` / `rgba(0,0,0,.7)` |
| First paint, dark (`tokens.css:807`) | `#1c1c1e` | `#000000` |
| Graphite light tile / dark page, tile | `#f9fafb` / `#16181b`, `#1c1f23` | `#ffffff` / `#0d0f11`, `#1a1d21` |
| Paper light tile / dark page, tile | `#fbf8f1` / `#1e1b17`, `#25221d` | `#fffdf8` / `#12100d`, `#211e19` |
| `--system-glaukos-fill` / `-on-fill` / `-text` (new) light | — | `#2a797d` / `#ffffff` / `#1d676a` |
| the same, dark | — | `#6bb6ba` / `#071f20` / `#89cfd3` |
| the same under increased contrast | — | starting values light `#1a5557` / `#ffffff` / `#12494b`, dark `#6bb6ba` / `#000000` / `#a5dfe2`; the 7:1 tests decide |
| `:root --accent*` | blue triple | glaukos triple; `[data-accent="glaukos"]` added; the eight others unchanged |
| `--tint-glaukos` / `-olive` / `-gold` (new) | — | light `#dcfcf4` / `#f0fad4` / `#fff5d6`; dark `#6fa39b` / `#8c9a4e` / `#d2ac47` |
| `--tint-opacity` (new) | — | light `0.5`, dark `0.10`; `0` under `.contrast-more` and in Graphite and Paper |
| `--tint-image` (new, utility `bg-page-tint`) | — | three radial gradients: glaukos from the top start corner, gold from the top end corner, olive from the bottom; sizes from `d.html` |
| `--motion-dur-card` / `-land` / `-enter` / `-moment` (new) | — | 100 / 160 / 240 / 400 ms |
| `--motion-stagger`, `--motion-rise`, `--motion-rise-answer` (new) | — | 30 ms, 8 px, 4 px |

Labels, fills, data colours, chart palette, shadows 2–3, `--easy` and `--count-new` (blue) are unchanged. Built-in theme and increased-contrast values are starting values: a value that fails a contrast test moves to the nearest passing one.

**Accent in code.** `ACCENT_COLORS` gains `"glaukos"` first; `DEFAULT_APPEARANCE.accent = "glaukos"`; storage key `athena.appearance.v2`: when v2 is absent and v1 exists, v1 is read, `blue` becomes `glaukos`, the result is saved as v2 (tests: blue moves once; purple stays; a Blue picked afterwards stays). New tests: glaukos triple passes the accent tests in four looks; label, label-2, label-3, `count-*` and `accent-text` pass 4.5:1 on the page composited with each tint colour at `--tint-opacity`.

**The tint layer.** One `aria-hidden` element directly inside the frame root, behind the split view, outside `<main>` (so it takes no part in the screen change). In the default theme the Linux sidebar paints no fill of its own, so the tint runs under it; with vibrancy or a built-in theme the sidebar is as today. Tiles, bars and popovers stay opaque.

**Accent-only-for-actions clean-up in part e:** ring → `--success`; "Coming up" today bar → `--success` (in AW-REF-b); sidebar icons → `--label-2`. `ProgressBar` keeps the accent until its screens are reviewed in AW-WORK (D shows none).

## 5. The three screens, the Decks page, and the tests that change

**Today (AW-REF-a).** Hero tile (32 px padding): ring (done of due today), greeting as `screen-title`, one `lead` sentence, **Study All** (`lg`), the streak as a `display` numeral with its label above the 12-week map (absent until the core value exists; "Day 1" after a missed day). "Decks" `section-title` with **New Deck** as a plain link. Deck tiles two across (`minmax(0, 1fr)` columns): name (two lines, tooltip), the three-part bar, labelled counts, subdeck names on one line, an always-visible **Study** pill; the name opens the deck. Only top-level decks with cards due, at most eight, in the user's order; one `ui` line says what is not shown and links to Decks. States: empty, loading (skeleton shaped like the tiles), error, done, worst case, 200 decks. The counts in that line are tallied from `study_deck_tree` in `home/model.ts`, as `summarize` does today.

**Decks (AW-REF-a, new `features/decks/DecksScreen.tsx`).** `screen-title` "Decks", a `lead` sentence with totals, **New Deck**, then the existing `DeckList` (moved here unchanged in behaviour: keyboard model, disclosure, inline rename, drag, delete with undo, context menu) in one tile with 44 px rows and labelled count columns. Registered in `screens.tsx` as a literal glob path; joins `SCREENS_WITH_OWN_H1`; `lazy-modules.spec.ts` list updated in the same step. ⌘⇧N works on both screens.

**Deck page (AW-REF-b).** One hero tile: "‹ Today/Decks" link, the name as `screen-title`, description in the prose width, **Study Now · 1 min** (`lg`) with Custom study, Options, Browse as plain links (filtered deck: Rebuild, Empty, Edit), the three `display` numerals in the label colour with dot labels at the end side. "Coming up" tile with numbers above the bars. Completion, empty, loading, error, worst-case states.

**Study (AW-REF-c).** Bar: leave button · last two path parts joined by "›" (tooltip: whole path) · session bar (6 px, one fill moved by transform, leading end in the last answer's colour, 160 ms) · undo chip (5 s, fades only) · the three counts · More actions. Card tile flat, `--r-xl`, anchored at its top edge. Show Answer: one wide filled pill. Answer buttons: two lines, `--r-tall`, Good filled; line 2 "in under 10 min" / "in 4 days" from a new long formatter beside the short one; the gloss yields first. Next card: the tile stays, content fades in 100 ms, no movement (today: 180 ms exit upward, spring entrance from 12 px). End screen: ring from old to new value, `display` headline, the streak sentence, three fact tiles (time, remembered of answered, until the next card), **Keep going · N cards left** or **Back to Today**. Until CCR-STUDY-SUMMARY is on `main`, the streak and the first two facts are absent. The session bar's fraction is answered-in-this-session over that plus core's remaining counts: display only.

**Kept contracts:** `data-app-frame`, `data-narrow`; the gallery hooks; one visible h1 in `main` per routed screen; "More actions", the "Card area" region, the answer names Again/Hard/Good/Easy; the accessible name of an answer button keeps "next in" so `keyboard.flows.spec.ts:91` (`/^Good\b.*next in/`) passes unchanged; `preloadScreen`'s call shape; `sheetOpen`.

**Tests that describe a changed flow (before → after; the master is second approver):**

| Test | Before | After |
|---|---|---|
| `home.test.tsx` "greets, summarises … lists decks with spoken counts" (incl. line 53) | Study All inside the summary card; a deck tree | Study All inside the hero tile; deck tiles with spoken counts and a Study button each |
| `home.test.tsx` tree keyboard, collapse, rename ×2, delete ×4, row-menu Add cards | Rendered in `TodayScreen` | Same assertions, rendered in `DecksScreen` (new `decks.test.tsx`) |
| `home.test.tsx` "studies a deck" | Row's hover icon / menu | The tile's Study pill |
| new | — | Only due top-level decks; at most eight; the rest line's numbers; its link opens Decks |
| `deck.test.tsx` "shows the counts … Study Now" | Button "Study Now"; counts in count colours | "Study Now · 1 min" (the estimate in the name); numerals in the label colour |
| `Reviewer.test.tsx` "shows deck name, counts …" | "Spanish::Vocabulary" | "Spanish › Vocabulary", whole path in the tooltip |
| `Reviewer.test.tsx` "answer buttons show interval labels" | "<10m" | "in under 10 min" (`format.test.ts` keeps its cases and gains the long ones) |
| `Reviewer.test.tsx` "shows the done state with a way back" | "All caught up", Back to Decks | The end screen; Keep going or Back to Today |
| `Reviewer.test.tsx` slot-role test | Three slots, outgoing slides | Re-read before deciding; the three-frame prefetch stays, only the visible motion changes |
| new | — | Undo chip shows after an answer, undoes on click, is gone and unclickable after 5 s (fake timers); Keep going requests the collection scope and never exceeds a limit (mock asserts the same call Study All makes) |
| `tokens.test.ts` (D4) | body 13/18 on macOS; radii 6/20; dark sidebar `#1e1e20` | 14/20 everywhere; 8/28; `#000000` |
| `insights.test.tsx:194–196`, the two primitive snapshot files (D4) | old utilities | new utilities, each listed |

## 6. Motion design

**Budgets (spec §2.5).** Hundreds a day: a fade of at most 120 ms, no movement. A screen change: done within 300 ms. Rare moments: one authored motion, at most 400 ms, start delay at most 100 ms. Reduce Motion: a 150 ms crossfade and nothing else.

**Wiring (AW-MOTION).** Every route change in `AppFrame` (`go`, Back, Forward, `onExit`, the launch route) goes through one function in `app-frame/screen-transition.ts`:
1. Save the leaving screen's scroll position under its history-entry key (`navigation.ts` gains a key per entry; screens mark their scroller `data-screen-scroller`, because screens scroll, not `<main>`).
2. Hold: make sure the incoming screen's code is loaded. `preloadScreen` grows to cover every screen and return a promise (its call shape in `main.tsx` stays valid) and is called on hover and focus of whatever leads there. Warm: synchronous. Cold: the old screen stays live for at most 150 ms.
3. `document.startViewTransition(cb)`; in `cb`: `flushSync(() => setNav(next))`, then wait for the screen's ready signal (`useScreenReady(loaded)`; a screen that does not report is ready on mount) or what is left of the 150 ms, then restore scroll on Back/Forward.
4. A second navigation calls `skipTransition()` on the running one.

**CSS (`theme.css`).** `:root { view-transition-name: none }`; `<main>` named; `::view-transition { pointer-events: none }`; the group clipped to `<main>`. Old screen out in 120 ms on `ease.fade`. Forward to a screen that opens with a title: fade, and at most three steps (opening block, next heading, all tiles together) rise 8 px, 30 ms apart, 240 ms each, once. Back and tool screens: the whole screen settles 8 px on `spring.smooth` (from above on Back). `data-nav="forward|back"` on `<html>` gives the direction. Shared element: the activated deck tile's name → the deck page title, named at the moment of navigation. Toolbar hairline and material from a `data-scrolled` attribute set by one capture-phase scroll listener. Tiles below the fold: `animation-timeline: view()` behind `@supports`.

**Fallback.** No `startViewTransition` (jsdom, old engines): today's plain `setNav`, so unit tests are untouched. A cold screen past 150 ms shows a tile-shaped skeleton; `<Loading />` only when a load fails.

**Degrade ladder (`design/frame-probe.ts`, one probe).** 3 full → 2 without the shared element → 1 fade only → 0 instant. When 3 of the last 5 screen changes exceed worst 34 ms or median 17 ms, step down one level and remember it on the device. Dev builds print the line per navigation; the motion lab shows last worst/median, the level and a reset. The same probe decides the Linux blur fallback.

**Motion lab first:** the card frame inside a transition snapshot on WebKitGTK; `overflow: clip` on the group; the shared element. If the frame captures blank, Study enters with a plain fade.

**In-screen motion built in AW-REF, not AW-MOTION:** card content fade, session-bar landing, undo chip, ring, streak tick, the deck tile's hover lift (a shadow layer whose opacity fades; the tile moves 2 px by transform).

## 7. Risks beyond the brief's §11, and where I disagree

**Risks**
1. **The reveal fade lives in the card sandbox.** `app/src/card-frame/` is not my path. Request to the master: the frame's own wrapper fades and lifts the part from `#answer` down (120 ms, 4 px; card HTML and note-type CSS untouched; off under Reduce Motion). Until it lands the reveal has no motion of its own. Shown to you at the gate either way.
2. **Hybrid `main`** between AW-PRIM and each screen's own step: new primitives in old layouts; Browse rows are 44 px at once. Part f fixes what the gates catch; looks are not finished until the screen's step.
3. **Scope grew:** a Decks screen, and AW-REF is three steps, not one.
4. **The gate depends on core work** (CCR-STUDY-SUMMARY) that is not mine. Sent to the master today; if it is late, the gate is late.
5. **Startup size:** 19,906 B of room at last count. Today gains tiles; the tint and accent add CSS while old and new utilities coexist. G7 per step; if AW-PRIM cannot fit I stop and report.
6. **R31 fix may not be expressible** as one formula for the two fluid titles; then they are fixed at 32 and the report says what Chromium draws differently.
7. **Every baseline moves in AW-PRIM** (tint, accent, radii, sizes), so the review of 413 pictures is by contact sheet and by the walker, not picture by picture alone.
8. **Banding of the dark glow** on your panel cannot be seen in a screenshot. If you see rings at the gate: weaker or none in dark. Never a blur.
9. **Every e2e test gains a transition** in AW-MOTION (Chromium has the API); focus and first-key timing is this codebase's recurring bug family (R26). Nav and first-key specs 3× in two engines before the PR.
10. **17 px in fixed-size windows** (Add, Note types, Settings sizes live in `app/src-tauri/`): if a form no longer fits, that is a request to the master.
11. **Selected table rows and text selection turn grey-green**, and Good (filled grey-green) sits beside Easy's blue dot: measured apart in AW-EXPLORE, judged by eye at the gate.
12. **macOS and Windows are checked by gates only;** baselines are Linux.

**Disagreements**
1. **With the spec I amended (§5.3, "the surface animates its height smoothly") and today's code:** animating height breaks the Hard rule (transform and opacity only). I build the tile's height change as instant, with the content fading, and show it at the gate. If it reads as a jump, I come back with options; I do not animate height.
2. **With the brief (carried from plan 1, still mine):** value flips belong in AW-PRIM, not AW-TOKENS (done); one mover at a time, not rise plus stagger; `flushSync` alone would snapshot an empty screen, so the callback also waits for the ready signal; the walker runs as a ratchet from AW-PRIM, not only at AW-CLEAN; copy casing stays untouched.
3. **With the brief's §8 ("entire Playwright suite" for AW-MOTION):** replaced by the CI speed policy and your answer 4: named specs with repeats locally, the full suite in CI; AW-PRIM alone gets the full local run.

## 8. Open questions

None blocking. One pause is built in: after approval and the docs commits, before the first commit under `app/`, I stop so you can set the effort.

## 9. Verification

- **Per step:** `just check-fast` before each commit; `tools/gates/run.sh --level quick --paths <changed>` and `--only G7` before the report; the step's named specs; the gallery by eye in light, dark and high contrast.
- **Baselines:** on a quiet machine, 2 workers, `PW_VISUAL=1 pnpm -C app exec playwright test e2e/gallery.visual.spec.ts --update-snapshots` for the step's sections only (all in AW-PRIM); every changed picture viewed; three no-update passes; before/after contact sheet under `docs/orchestration/reports/assets/<STEP>/`. The master verifies with its own G6.
- **R31:** zero differences on part a alone; `node tools/smoke/opsz.mjs --expect-applied` green in the real webview.
- **Real app:** `just dev` on the T480 for each AW-REF step and AW-MOTION: Today → a deck tile → Study → answers → end → Keep going → Back; frame-time line read from the console (worst ≤ 34 ms, median ≤ 17 ms; your own check at the gate).
- **Reports to you:** now; at the gate; when AW-CLEAN has merged.

## 10. First actions after approval

1. Log this session (owner answers verbatim, the master's message and my reply) in `notes/apple-designer-log.md`; copy this plan to `notes/apple-designer-plan-4-build.md`; update notes; delete `handoffs/APPLE_DESIGNER_HANDOFF.md` (its own text says so). Commit on `agent/apple-designer/AW-REPLAN`, files by name, with the trailer.
2. Send the master: the step table with sub-step ids for ASSIGNMENTS/PROGRESS/BOARD, the card-frame request (risk 1), and a reminder that CCR-STUDY-SUMMARY gates AW-GATE.
3. Wait for BATCH-17 and BATCH-18 on `main`; tell the master; `git switch --no-track -c agent/apple-designer/AW-PRIM origin/main`; re-measure G7 room.
4. **Pause for your effort setting.** Then AW-PRIM part a, starting with the two measurements.
