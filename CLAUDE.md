# Excalidraw Slideshow — context for Claude

Read this first. It is loaded automatically at the start of every session.

## What this project is

A web app (https://excalidraw-slideshow.vercel.app, installable and fully
offline) that presents any `.excalidraw` board as a slideshow: open a
board, then the left and right arrow keys move page to page. The owner draws
long boards on excalidraw.com with each "page" stacked vertically, and the
Obsidian Excalidraw plugin can't handle their size (7–35 MB, many embedded
images). This app replaces that. Boards never leave the owner's PC: the
browser reads them from folders the owner connects.

The owner is new to Windows dev tooling and learning frontend development
(their main project is Boardkit, `C:\Users\alexc\Projects\boardkit`; this
project copies its conventions). Keep explanations short with exact
click-by-click steps. Explain design decisions briefly as you go.

## Hard rules

- **Never modify the owner's `.excalidraw` files.** The app only reads them.
  Boards live in `C:\Users\alexc\OneDrive\New folder\` and
  `C:\Users\alexc\Documents\Obsidian Vault\`. Test against copies, and never
  commit a board (`*.excalidraw` is gitignored).
- **Arrow-key paging is the product.** Anything that makes ←/→ less reliable
  is a regression, whatever else it gains.
- **Changes made while viewing are temporary.** Anything the owner changes
  on a board in the app (opacity today, more later) is for that viewing only:
  kept in memory while the board is open, never written to the file and never
  saved in the browser. Closing the board forgets it all. The exceptions
  the owner asked for: page cuts moved by hand (W), and text and pictures
  added on top of a board (T, I), are kept in the browser when the owner
  presses Save (after an "are you sure?"), and only then.
- **Additions never pass for the board.** Added text and pictures always
  carry a visible "Added" mark, and the board's own elements can never be
  removed or changed; only additions can be moved or removed.
- **Works offline.** No runtime CDN loads. Excalidraw and its fonts ship from
  `node_modules` / `public/fonts`, and the service worker precaches the build.
- **Never reload mid-presentation.** New versions apply themselves, but only
  while the library is showing (`app/useAutoUpdate.ts`).

## Priorities, in order

1. ←/→ always land on the right page, fitted to the screen
2. Page detection that needs no setup on any board
3. Opening a board is one click
4. Very clean code
5. Easy to extend later

## How to work

- `PLAN.md` lists what is queued and what is deliberately not being built.
  Read it before starting; update it when something lands.
- Every change must end with a running application.
- Before writing code, say what you are building and why.
- After finishing a piece of work, record anything architecturally
  significant in `ARCHITECTURE.md`.
- `PROJECT.md` is a plain-language snapshot the owner pastes into Claude
  chat. When a commit changes what's built, what's next, or the stack,
  update it (and its "Last updated" line) in the same commit. Keep it to
  about one screen, with the same five sections every time: What it is,
  Stack, What works now, What's next, Open problems.

## Non-negotiable technical rules

- **Layering.** Dependencies point one way:
  `app -> features -> lib -> domain -> styles`.
  `domain/` imports no React and no Excalidraw. Ever. It is where page
  detection and camera maths live, and it is what the tests cover.
- **No hardcoded visual constants.** Every colour, spacing, radius, duration
  and z-index comes from `src/styles/tokens.css`. Styling is CSS Modules.
- **Excalidraw is read-only here.** It runs with `viewModeEnabled`; the app
  moves its camera through `updateScene`, and may change how elements are
  drawn for the current viewing (see the temporary-changes rule above).
  The only editing is adding text and pictures on top (see above); don't
  add more without the owner asking.
- Excalidraw's internal class names (hidden in `styles/global.css`) are not a
  public API. After upgrading `@excalidraw/excalidraw`, check the menu, zoom
  buttons and help icon are still hidden.

## Stack

Vite, React 19, TypeScript (strict), `@excalidraw/excalidraw`, CSS Modules,
Vitest, oxlint. No state library: the app's state is a handful of
`useState`s. Add one only if that stops being true.

## Git

One commit per coherent change, on `main`, made only after `npm run build`
and `npm test` pass. Any change under `src/features/` or `src/app/` must
also pass `npm run e2e:all` (every e2e script against a local production
build on :5181) before committing.

Subject line: a short imperative description. Body: a short bullet list of
what changed and why, not a file listing. Do not commit work in progress.

Bump `package.json`'s patch version (0.0.1 -> 0.0.2 -> ...) in every commit
that ships a user-visible change. It's shown on the library screen
(`VersionBadge`), so the owner can check they're running the latest build.

Remote: `github.com/AlexLCBranco/excalidraw-slideshow` (private). Vercel
deploys every push to `main` that changes more than list files ("Deploying"
below). One push per batch ("Batches" below).

## Testing policy

Automate every check that can be automated: unit, integration, and end-to-end
with Playwright, using throwaway data the test creates and deletes itself. Never hand the owner a manual checklist for something a
script can do. Manual steps only for what truly can't be automated (browser
permission prompts like folder pickers, and judging feel/usability). Keep
those to the minimum, say why each one can't be automated, and give one short
step at a time.

**Vercel requests are a budget** (owner, 2026-11-24: the free plan's 1M CDN
requests a month are shared by all his projects, and going over pauses them
all; a full live Playwright run costs thousands of requests). Every page,
file, API call and prefetch on the live site counts; local runs cost nothing.
- The full Playwright suite runs locally (against a local production build),
  never against the live site unless the owner asks for it.
- After a push the live site gets only a small smoke check (it loads, the
  version, one throwaway create + delete): tens of requests.
- Check the live `/version.json` at most every 30 s and stop once it shows the
  new version; don't browse the live site when a local run shows the same.

## Commands

```bash
npm run dev      # dev server on :5180 (use this while coding)
npm run build    # type-check + production build
npm test         # unit tests for domain/
npm run lint     # oxlint
npm run e2e:all  # build, serve on :5181, run every e2e script against it
```

The owner uses the deployed site, installed as an app from Edge/Chrome.
`Start Slideshow.bat` still builds and serves `dist/` on :5181 as a local
fallback. The ports are fixed on purpose: connected folders are remembered
per address, so every address (5180, 5181, vercel.app) has its own library.

The service worker only runs in production builds. The desktop app's browser
pane can't register service workers at all, so test offline behaviour in
headless Edge (e.g. `playwright-core` with `channel: "msedge"`).

## Batches: one session builds one batch (owner's rule, 2026-12-05; same text in every repo)

Why: a session that builds many items fills its context, gets summarised, forgets its own earlier decisions and
costs the owner far more usage. Short sessions are cheaper and make fewer mistakes.
- "build the backlog" / "next batch": build the top batch only, then stop. "build Batch X": that batch only.
  "next": the top item only. "build <ID>": that item only.
- Every item under Ready in `FEATURE_BACKLOG.md` has a `**Batch:** <letter>` line right under its `**In short:**`
  line. Batches are chosen in Claude chat when the spec is written (2 to 4 items that touch the same part of the
  app). The items of a batch sit together in the file, in build order. Never change a batch letter or move an item
  between batches. An item with no `**Batch:**` line is a batch of its own. Items outside Ready have no batch.
- "The top batch" is the batch of the first item under Ready that is not blocked. One session builds one batch and
  nothing else. When the batch is closed out, stop, even if the owner's first message said "build the backlog" and
  even if there is room left. The report names the batches still waiting.
- Blocked items in the batch are skipped as usual (or unblock themselves, where this file has that rule) and stay
  in the backlog with their batch letter.
- The build runner's sessions (rule of 2026-12-28; the message says "The build runner started this session"): the IDs
  the message names are the whole job. Items of the same batch with a `Blocked:` line are left out on purpose; they are
  not a difference. Nobody will answer a question, so never end on one: a question for the owner goes in that item's
  `Blocked:` line. If a named ID is not under Ready on `main`, or is still blocked, leave it, build the other named ones,
  and list what was left and why at the end of the report. Build nothing only when none of the named items can be built.
- The chain message (backlogkit BL-86; it starts with "Build these batches one after another"): the chat that gets it is
  a foreman and builds nothing itself. For each batch the message names, in that order, it starts one fresh sub-agent
  (never a fork: a clean memory is the point), tells it which batch and IDs to build by this file's rules, and waits
  until it is done, touching nothing in the folder meanwhile. The sub-agent is that batch's one session: its own full
  check, one push, its report in `REPORTS.md`. It must not end its turn before the check has ended and the push is done:
  it starts the check in the background, writing to a log, and looks at that log in one waiting command.
  Items the message calls stuck are left out on purpose; they are not a difference. The foreman keeps only the ten
  lines of each report and never answers a `Blocked:` question. It checks on `origin/main` that the batch really was
  pushed, and stops the chain at the first batch that was stopped, failed its check or built nothing. It also writes
  the chain's two lines, at the top of `REPORTS.md` (make the file if there is none), each a heading with nothing under
  it, committed and pushed at once and alone. backlogkit reads them (BL-87), so keep them exact; an item with no batch
  is named by its ID:
  before the first batch `## <YYYY-MM-DD> — Chain started: Batch A, Batch Q, BD-9`, and at the end
  `## <YYYY-MM-DD> — Chain ended: built all 3` or
  `## <YYYY-MM-DD> — Chain ended: built A, Q · stopped at BD-9: <why, in one sentence>` ("built none" when none was).
- Never work through an auto-compact. If the session's context is past about half, or it has been summarised once,
  finish the item in hand, close out what is finished, stop, and say which items of the batch are left.
- One item at a time: finish an item and commit it (code, version bump, lists) before touching the next. Never
  leave edits of the next item in the tree while testing or pushing the one before.
- After editing a list file (`FEATURE_BACKLOG.md`, `BUILT.md`, `IDEAS.md`, `REPORTS.md`), check with `git diff --stat`
  that it really changed before you commit: an edit can fail silently (it has, on Windows line endings).
- Tests while building an item: only that item's own tests. The repo's full check (everything this file asks for
  before a push) runs once per batch, on a clean tree, before the push.
- Never start a test command in watch mode. Give every test command a time limit of 10 minutes; if it is still
  running then, stop it, find out why, and say so in the report.
- Only one full check runs on the PC at a time (backlogkit BL-76). At closeout, run each command of the full check as
  `node scripts/full-check.mjs "<command>"`, in the background: it first waits for another repo's check to end. The
  10 minutes count from its "Running now" line, and it stops the command itself then. Tests while building an item do
  not go through it. If it waited, the report says so ("waited 12 min for calendarkit's check"). The script is the same
  in every repo: change it in backlogkit only.
- Closeout, once per batch: full check, one push, one live version check if the repo has a live site (inside the
  Vercel budget, where this file has one), the lists and the report as this file asks, then a report to the owner
  of at most ten lines.
- Where the repo has a `REPORTS.md`, the report's heading there names the batch:
  `## <YYYY-MM-DD> — Batch A: <the IDs built>` (backlogkit reads it).

## Deploying (backlogkit BL-74, 2026-12-22)

Vercel allows 100 deployments a day for all the owner's projects together, so its automatic deployments are off for `main`
(`vercel.json`). The `deploy` workflow (`scripts/deploy.mjs`) starts one per push through a Deploy Hook (secret
`VERCEL_DEPLOY_HOOK`), unless the push only changed list files (`FEATURE_BACKLOG.md`, `BUILT.md`, `IDEAS.md`, `REPORTS.md`).
- A push of only list files puts nothing live, so there is no new deployment or commit to wait for after it.
- A red `deploy` check means that push is not live. By hand: GitHub → Actions → deploy → Run workflow.
- Never write `[skip ci]` in a commit that changes the app: it skips the `deploy` workflow too.
- A workflow that pushes to `main` itself (`GITHUB_TOKEN`) starts no other workflow: it must run `scripts/deploy.mjs`.
