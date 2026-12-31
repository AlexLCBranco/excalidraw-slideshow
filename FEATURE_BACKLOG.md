# Feature backlog — excalidraw-slideshow

Planned work only, nothing built. What was built and why lives in `ARCHITECTURE.md`; ideas not yet asked for stay in `PLAN.md` ("Queued").
Specs are written here from Claude chat. Item IDs are ES-1 and up: a new item takes the highest ES number written anywhere in this file, plus 1, so no number is skipped (never reused; ES is this repo's prefix, unique across the owner's repos).
Items are grouped in batches (`**Batch:**` line, set in Claude chat): one Claude Code session builds one batch, top batch first.

## Ready

_Nothing ready. ES-1 (save file beside the boards) was built in v0.0.31; see `ARCHITECTURE.md`._

### ES-2 — Smaller screens and split screen
**In short:** Every page of Excalidraw Slideshow stays usable on the owner's smaller monitor and in a half-screen window.
**Batch:** A
**Why (owner, 2026-12-31, Claude chat, "we gotta fix the view of all our websites on smaller screens and split screens man its fucking terrible", "i started using a smaller monitor and our fucking shit loses a lot of value", and, when the first items only covered five sites, "it should go fro all my apps"):** the sites were drawn for one big window (about 1900 x 870). CalendarKit goes first (CK-201) and writes the rules down; this is the same pass here.
**What:**
1. Blocked until CalendarKit's CK-201 is built: read its `docs/NARROW.md` on that repo's `main` and follow its rules and its order of what gives way.
2. The size that comes first and must look right, not only pass: his smaller monitor, 1280 x 1024 at 100% scale, a full browser window of about 1280 x 890 (measure it). Then half of his big screen (960 wide), half of the small one (640 wide), and his big window (about 1900 x 870), which must not get worse.
3. At each: no sideways scroll of the page, no text over other text, every control reachable.
4. A slide always fits the window whole, at any of these sizes; the controls never cover it.
5. Owner's standing rule (2026-12-31): "a public version of any of his sites must work on every screen size, because it is public; a private site only has to fit the screens he uses". If this repo has a public version, that one is walked from 360 px to 2560 px wide (the sizes of CalendarKit's CK-202).
6. An automated walk with the repo's own browser test tool opens every page at those sizes and fails on sideways overflow or overlapping boxes, in the full check, so he does not test it by hand.
7. The report shows each page at 1280 x 890 and lists what each one drops at each width.
**Tests:** the overflow walk at the sizes above.
**Estimate:** build ~60 to 120 min · suite as the repo's full check
