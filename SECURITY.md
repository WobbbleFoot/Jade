# Security policy

Athena is a free, open-source study app. We take the safety of your collection seriously, and we want to hear about problems before they hurt anyone.

## How to report a vulnerability

Please report it privately, not in a public issue.

1. Open this repository on GitHub.
2. Go to the **Security** tab.
3. Choose **Report a vulnerability** (GitHub private security advisories).

Only the maintainers and you can see the report. We publish no email address for security reports, so please use the form above.

## What to include

- What you found and which part of Athena it affects (card display, plugins, sync, import, the updater, and so on).
- The version or commit, and your operating system.
- Steps to reproduce it. A small sample deck, plugin or file that triggers it is ideal.
- What an attacker could do with it (for example "a shared deck can read another file").
- Whether you have already told anyone else, and whether you want to be credited.

Please test only against your own data and your own machine. Do not attack the sync service or anyone else's account.

## What to expect

- We aim to acknowledge your report within **7 days**.
- We aim to give a first assessment within **14 days** and keep you updated.
- We aim to fix confirmed problems in a timely way, with the most serious first, and to publish a fix and an advisory. We will credit you unless you prefer not to be named.
- We ask you to keep the details private until a fix is available, or for 90 days, whichever comes first. If we need longer we will tell you why.

Athena is a volunteer project, so these are goals and not guarantees.

## Supported versions

Security fixes go to the **latest released version** only. Please update before reporting, and tell us if the problem is already fixed in the newest release. Pre-release builds (alpha and beta) are supported on a best-effort basis.

## Scope

In scope: the desktop app, the card display sandbox, the plugin system, deck and package import, the update mechanism, and the sync server in this repository.

Out of scope: problems that need an attacker who already controls your computer or account, issues in third-party software we do not ship, and reports that only suggest extra hardening without a way to cross a security boundary.
