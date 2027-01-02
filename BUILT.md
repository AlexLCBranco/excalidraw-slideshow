# Built — excalidraw-slideshow

Shipped work only, newest first.

## 2027-01-02
- ES-2 — Smaller screens and split screen (v0.0.32)
  The library, slides, panels and workbooks fit your 1280 x 1024 monitor, half of either screen, and any window down to a phone: nothing sideways, no buttons off the edge, the slide whole and never under the controls.

## 2026-12-23

### Internal
- Full checks that wait stand in line, first come first served; a session the build runner started goes first (`scripts/full-check.mjs`, backlogkit BL-77)
- Only one full check runs on the PC at a time: a second one waits its turn (`scripts/full-check.mjs`, backlogkit BL-76)

## 2026-12-22

### Internal
- Saving the backlog, ideas and reports no longer uses up one of Vercel's 100 deployments a day (backlogkit BL-74)
  Checked live: the push with this change made exactly one deployment; this line was then saved in a push of its own, to check that it makes none.

## 2026-12-18
- ES-1 — Keep a save file beside the boards in each connected folder (v0.0.31)
  Your added text, pictures, page cuts and groups are also saved to a file in the board folder, so clearing the browser loses nothing.
