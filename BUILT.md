# Built — excalidraw-slideshow

Shipped work only, newest first.

## 2026-12-23

### Internal
- Full checks that wait stand in line, first come first served; a session the build runner started goes first (`scripts/full-check.mjs`, backlogkit BL-77)
- Only one full check runs on the PC at a time: a second one waits its turn (`scripts/full-check.mjs`, backlogkit BL-76)

## 2026-12-22

### Internal
- Saving the backlog, ideas and reports no longer uses up one of Vercel's 100 deployments a day (backlogkit BL-74)
  Checked live: the push with this change made exactly one deployment; this line was then saved in a push of its own, to check that it makes none.
