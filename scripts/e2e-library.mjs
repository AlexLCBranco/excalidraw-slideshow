// End-to-end check of the library's "Welcome back" step, in headless Edge.
//
//   npm run e2e:library                          against the live site
//   npm run e2e:library -- http://localhost:5181 against `npm run build && npm run preview`
//
// On a new visit the browser wants one click before the app may read the
// connected folders and files again. Checks, with many files connected (the
// owner had 17): the "Show my boards" button is on screen, not pushed below a
// long list of connected names; and one click gets past this step, even when
// the browser refuses all but the first prompt. Chrome only shows one permission
// prompt per click and throws on the next, so the browser's permission calls
// are stood in for here: the first request in a page is granted, later ones
// throw, as in Chrome.
// It makes its own boards in a temp folder and deletes them, and runs in a
// fresh browser profile, so nothing it connects is left behind.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "https://excalidraw-slideshow.vercel.app";
const COUNT = 24;

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

// ---- Throwaway boards ----

const dir = mkdtempSync(path.join(tmpdir(), "e2e-library-"));
const board = JSON.stringify({
  type: "excalidraw", version: 2, source: "e2e",
  elements: [{
    id: "r", type: "rectangle", x: 0, y: 0, width: 800, height: 500, angle: 0, strokeColor: "#1e1e1e",
    backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0,
    opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1,
    isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  }],
  appState: { viewBackgroundColor: "#ffffff" }, files: {},
});
const files = Array.from({ length: COUNT }, (_, i) => {
  const file = path.join(dir, `e2e-library-a-rather-long-board-name-${String(i + 1).padStart(2, "0")}.excalidraw`);
  writeFileSync(file, board);
  return file;
});

// ---- Browser ----

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);

try {
  // Connect every board, the way the owner did: dropped from File Explorer, a few at a time.
  await page.goto(BASE);
  await page.waitForSelector("text=/^v\\d+\\.\\d+\\.\\d+/");
  for (let i = 0; i < COUNT; i += 6) {
    const data = { items: [], files: files.slice(i, i + 6), dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x: 500, y: 400, data });
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", x: 500, y: 400, data });
    await cdp.send("Input.dispatchDragEvent", { type: "drop", x: 500, y: 400, data });
    await page.waitForURL(/\/view\//, { timeout: 30_000 });
    // Let the group finish opening: leaving mid-load aborts the navigation back.
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    await page.goto(BASE);
    await page.waitForSelector("text=/^v\\d+\\.\\d+\\.\\d+/");
  }
  const connected = await page.locator("[aria-label='Connected folders and files'] li").count();
  check(connected === COUNT, `all ${COUNT} dropped boards are connected (${connected})`);

  // A new visit: the browser hasn't allowed anything yet, and grants one prompt per page, as Chrome does.
  await context.addInitScript(() => {
    const granted = new Set(JSON.parse(sessionStorage.getItem("e2e-granted") ?? "[]"));
    let asked = false;
    FileSystemHandle.prototype.queryPermission = async function () {
      return granted.has(this.name) ? "granted" : "prompt";
    };
    FileSystemHandle.prototype.requestPermission = async function () {
      if (asked) throw new DOMException("User activation is required to request permissions.", "SecurityError");
      asked = true;
      granted.add(this.name);
      sessionStorage.setItem("e2e-granted", JSON.stringify([...granted]));
      return "granted";
    };
  });
  await page.reload();
  const button = page.locator("button:has-text('Show my boards')");
  await button.waitFor({ timeout: 10_000 });
  const box = await button.boundingBox();
  const height = page.viewportSize().height;
  check(box !== null && box.y + box.height <= height, `“Show my boards” is on screen with ${COUNT} things connected (bottom ${Math.round(box?.y + box?.height)} of ${height}px)`);

  // The headless browser can't read a dropped file again after a reload, whatever the
  // permission says, so this checks the click gets past this step, not the board cards.
  await button.click();
  const passed = await page.waitForSelector("text=Welcome back", { state: "detached", timeout: 10_000 }).then(() => true, () => false);
  check(passed, "one click gets past “Welcome back”, even when the browser refuses all but the first prompt");
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
