// End-to-end check of the library on a new visit, in headless Edge.
//
//   npm run e2e:library                          against the live site
//   npm run e2e:library -- http://localhost:5181 against `npm run build && npm run preview`
//
// On a new visit the browser wants a click before the app may read the
// connected folders and files again, one prompt per click. Checks, with many
// files connected (the owner had 17): the boards are listed straight away as
// last time, pictures included, before any click; the "Show my boards" button
// is on screen, not pushed below a long list of connected names; and a click
// on a card asks the browser for that board. Chrome only shows one permission
// prompt per click and throws on the next, so the browser's permission calls
// are stood in for here: the first request in a page is granted, later ones
// throw, as in Chrome.
// It writes its own boards to the browser's private storage (OPFS), whose file
// handles are real and readable here, unlike dropped files in a headless
// browser, and connects them as the app would. It runs in a fresh browser
// profile, so nothing it makes is left behind.
import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "https://excalidraw-slideshow.vercel.app";
const COUNT = 24;
const VERSION = "text=/^v\\d+\\.\\d+\\.\\d+/";

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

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
const names = Array.from({ length: COUNT }, (_, i) => `e2e-library-a-rather-long-board-name-${String(i + 1).padStart(2, "0")}.excalidraw`);

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

try {
  // Connect every board as its own file, the way the owner's dropped files were.
  await page.goto(BASE);
  await page.waitForSelector(VERSION);
  await page.evaluate(async ({ names, board }) => {
    const root = await navigator.storage.getDirectory();
    const handles = [];
    for (const name of names) {
      const handle = await root.getFileHandle(name, { create: true });
      const out = await handle.createWritable();
      await out.write(board);
      await out.close();
      handles.push(handle);
    }
    const db = await new Promise((resolve) => {
      const open = indexedDB.open("excalidraw-slideshow", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("kv");
      open.onsuccess = () => resolve(open.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(handles, "sources");
      tx.oncomplete = resolve;
    });
    db.close();
  }, { names, board });
  await page.reload();
  await page.waitForSelector(VERSION);
  const connected = await page.locator("[aria-label='Connected folders and files'] li").count();
  check(connected === COUNT, `all ${COUNT} boards are connected (${connected})`);

  const cards = page.locator("main ol button:has-text('e2e-library')");
  const first = cards.filter({ hasText: "name-01" });
  // Let the first card draw its picture, as it would have on an earlier visit.
  await first.scrollIntoViewIfNeeded();
  await first.locator("img").waitFor({ timeout: 30_000 });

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
  await page.waitForSelector(VERSION);
  // As the app opens: at the top (a reload would keep the scroll from before).
  await page.evaluate(() => window.scrollTo(0, 0));
  await cards.first().waitFor({ timeout: 10_000 }).catch(() => {});
  const listed = await cards.count();
  check(listed === COUNT, `before any click, all ${COUNT} boards are listed as last time (${listed})`);

  const button = page.locator("button:has-text('Show my boards')");
  const box = await button.boundingBox({ timeout: 5000 }).catch(() => null);
  const height = page.viewportSize().height;
  check(box !== null && box.y + box.height <= height, `“Show my boards” is on screen with ${COUNT} things connected (bottom ${box ? Math.round(box.y + box.height) : "none"} of ${height}px)`);

  await first.scrollIntoViewIfNeeded().catch(() => {});
  const pictured = await first.locator("img").waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check(pictured, "…with last time's pictures");

  const third = cards.filter({ hasText: "name-03" });
  if (await third.count()) await third.click();
  await page.waitForURL(/\/view\//, { timeout: 10_000 }).catch(() => {});
  const asked = await page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e-granted") ?? "[]"));
  check(asked.length === 1 && asked[0] === names[2], `a click on a card asks the browser for that board (${asked.join(", ") || "nothing asked"})`);
  check(page.url().includes(encodeURIComponent(names[2])) || page.url().includes(names[2]), `…and opens it (${page.url()})`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
