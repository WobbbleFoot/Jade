# The owner's gate (P19.05): Today, the deck page, Study

**For:** wobbblefoot. **Prepared by:** apple-designer [935380], 2026-12-05. **State:** main `f1cb898c`, which includes AW-PRIM, AW-REF-a/b, AW-REF-c (c1, c2, c3 and the edges) and AW-MOTION-a.

## Look at
- **Contact sheets** (before = `main@04e674c6`, just before the redesign touched a screen; after = `main@f1cb898c`):
  - `docs/orchestration/reports/assets/AW-GATE/sheet-light.png`
  - `docs/orchestration/reports/assets/AW-GATE/sheet-dark.png`
- Each sheet shows Today, the deck page, the Study question, the Study answer and the end of a session.
- Earlier detail sheets: `reports/assets/AW-REF-c1/sheet-study.png`, `reports/assets/AW-REF-c2/sheet-end.png`.

## Try it (the only place the feel can be judged)
`just dev` on `main`, on the T480. Then:
1. Today: the deck tiles. Click a deck's name.
2. The deck page: Study Now.
3. Study: Space to show the answer; 1–4, or the buttons, to answer. Watch the bar at the top fill, and the "Undo Good" chip.
4. Answer a few cards until the end screen: watch the ring sweep. Then Keep going, then Back to Today.
5. Also try: Back/Forward between screens, the sidebar toggle in Study, dark mode, and Reduce Motion in your system settings.

## Questions (one word each is enough)
1. **Text size, black dark mode, pill buttons, flat tiles:** right, or not yet?
2. **The toolbar in Study:** keep the quiet toolbar (one bar on top with only the sidebar button), or merge it into the Study bar so there is one row?
3. **The end screen's ring** says "7 studied" (answers today) beside "6 cards done." (different cards). Keep both, or show one number?
4. **"Keep going · 8 cards left"** can be a little high. The app's core counts due cards, and the queue then skips sibling cards. Options: keep it, say "about 8", or ask the core for the exact number.
5. **Next, after this check:** when you open a deck from Today, its name could glide into the deck page's title. Would that feel good, or like decoration? (It isn't built yet; it's planned.)
6. **Anything that still feels clunky?**

## Known, already named
- Fixed before this gate (GALLERY-STUDY-PAGE, `f1cb898c`): the gallery's Study pictures now sit on the page grey, as the app does, so the card tile shows.
- Not built yet: the streak number ticking once (AW-CLEAN); the screen-change motion parts b and c (AW-MOTION-b/c, after this gate); narrow race paths in navigation (AW-NAV-RACES, after this gate).
- App size: total +7.82 % of the +10 % budget (49,271 B left); startup +1.94 %.
