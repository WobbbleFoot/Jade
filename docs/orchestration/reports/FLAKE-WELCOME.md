# FLAKE-WELCOME report

## Summary
- Root cause (CI log of run 46170653821): `Error: focus left the modal at SPAN|||0,0`. After Tab, Base UI parks focus on an invisible `[data-base-ui-focus-guard]` span, then moves it back inside. On a slow runner the test read focus inside that window. The product is correct (no key is lost; the guard bounces focus within a frame); the test read too early.
- Second race, reproduced locally (2 of 90 failed at 4 workers): after Escape, `activeElement` is `<body>` for a frame or two before Base UI restores focus to the opener (import sheet). The product restores it; the test checked instantly.
- Fix (test only, `app/e2e/a11y/`): new `settleFocus` helper polls for "not a focus guard and inside the dialog". Used on open, after each Tab in `tabThrough`, after Shift+Tab, and before the first Tab in the welcome flow. The `<body>` check is now `expect.poll`. The sync flow focuses the first field explicitly and waits for its value before Tab-typing. No timeouts, skips or retries added; assertions are unchanged, only retried until true (5 s, then fail).
- macOS: the spec uses Tab only inside dialogs (focus is set explicitly elsewhere). Not run on macOS here.

## Proof
- Before: `-g "import|sync" --repeat-each=15 --workers=4`: 2/90 failed ("focus returns to the page, not to <body>").
- After: same command 90/90; welcome `--repeat-each=15 --workers=4` 45/45.
- Earlier full spec `--repeat-each=5 --workers=2`: 134/135 (the one failure was the body race, fixed afterwards).
- CPU load (busy loops I started, expired by timeout): welcome `--repeat-each=5 --workers=2` 15/15. The guard race itself did not reproduce locally; it is evidenced by the CI log.
- Full `e2e/a11y` folder: 87 passed. This base lacks the A11Y-FOLLOWUPS `SIDEWAYS_AT_200 = []` change, so that pass is not recorded here.
- Each invocation started a fresh dev server on its own PW_PORT.

## Gates
ESLint and Prettier on `app/e2e/a11y` clean. Quick gate: see final message.

## Review (ponytail-review)
No must-fix. The poll still fails after 5 s if focus really sticks on a guard or in `<body>`.

## CCR
None.
