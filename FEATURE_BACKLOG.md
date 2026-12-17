# Feature backlog — excalidraw-slideshow

Planned work only, nothing built. What was built and why lives in `ARCHITECTURE.md`; ideas not yet asked for stay in `PLAN.md` ("Queued").
Specs are written here from Claude chat. Item IDs are ES-1 and up: a new item takes the highest ES number written anywhere in this file, plus 1, so no number is skipped (never reused; ES is this repo's prefix, unique across the owner's repos).
Items are grouped in batches (`**Batch:**` line, set in Claude chat): one Claude Code session builds one batch, top batch first.

## Ready

### ES-1 — Everything the app remembers is also saved to a file beside the boards
**In short:** What you add to boards and how you set them up (added text and pictures, page cuts, page heights, groups) is saved to a file in the connected folder, so it survives a dead PC or cleared browser data once that folder is backed up.
**Batch:** A
**What:** from the owner 2026-12-17, asking what he loses if his PC dies: "i dont want to lose the excalidraw-slideshow library i thot they all went to like a folder". Today the boards are files in the connected folder, but everything in `src/lib/storage.ts` lives only in this browser (localStorage `excalidraw-slideshow:*` and the IndexedDB store, including `added:<board>`), and the folder is opened with `mode: "read"`, so none of it reaches disk. Proposed in Claude chat (the owner said "ok" to "a feature that saves them to a file in the same folder, the way the gauntlet does"); the details below are the chat's proposal, not the owner's words:
- one save file per connected folder (suggested name `slideshow-save.json`, pictures as files in a `slideshow-save` folder beside it, not as text inside the json), holding for every board of that folder: additions (text and pictures), page cuts, page height, groups, last page shown and last opened;
- written automatically a short while after any of these changes, never on the page's own thread if it is heavy, and never blocking ←/→;
- the board files themselves are never changed, renamed or moved (the app's hard rule stays); only the save file and its pictures folder are written;
- writing needs write permission on the folder: ask once, in plain words that say why, and keep working exactly as today (browser only) if the owner says no, with a small visible "not saved to the folder" note;
- on start, and when a folder is connected: if the folder has a save file and this browser has nothing for a board, load it from the file with no question; if both have something different for the same board, keep the newer and never silently drop the other (keep the older one as a second, dated copy inside the `slideshow-save` folder);
- a visible line somewhere quiet says when the folder was last saved, as the gauntlet's whiteboard does;
- thumbnails and other things that can be rebuilt are not saved.
Boards opened as single files (no connected folder) are out of scope here: say so in the report and propose what to do.
**Tests:** unit, in `domain/`: the save format round-trips every kind of addition, cuts, heights and groups; a file from an older version still loads; merging browser and file keeps the newer and loses nothing. e2e with a temporary folder: add text and a picture to a board, the save file and the picture file appear; clear the browser's storage, reconnect the folder, the additions, cuts and groups are back; the board file's bytes are identical before and after; with write permission refused, the app works as today and shows the note; ←/→ timing is not slower while a save runs.
