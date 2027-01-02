// End-to-end check that every screen fits every window size, in headless Edge (ES-2).
//
//   npm run e2e:fit -- http://localhost:5181              against `npm run build && npm run preview`
//   npm run e2e:fit -- http://localhost:5181 --shots DIR  also saves a picture of each screen at the owner's sizes
//
// Opens the library, a board, a board with named frames and a workbook, each
// with every panel it can show, and resizes the window to each size below. At
// each it lists what doesn't fit (`misfits`), and for a slide, whether it is
// whole on the screen with no control over it. The boards are made here, and
// each part runs in a fresh browser profile. The parts run side by side.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "http://localhost:5181";
const shotsAt = process.argv.indexOf("--shots");
const SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const WORKBOOK = path.resolve(import.meta.dirname, "../tests/fixtures/UselessThotsBrRDD21.xlsx");
const VERSION = "text=/^v\\d+\\.\\d+\\.\\d+/";

/** The owner's windows: the small monitor, half of each monitor, the big one. These get pictures. */
const OWNER = [[1280, 890], [960, 870], [640, 870], [1900, 870]];
/** In between and low windows, then every other width a visitor may have, phones to big monitors. */
const OTHERS = [
  [1280, 650], [1366, 890], [1536, 890], [960, 650], [640, 650],
  [360, 640], [360, 870], [390, 870], [430, 870], [600, 870], [768, 870], [1024, 870], [1920, 1040], [2560, 1300],
];

let checks = 0;
const failures = new Map();
/** One line per problem, with every size it shows at. */
const problem = (screen, what, size) => {
  const key = `${screen}: ${what}`;
  failures.set(key, [...(failures.get(key) ?? []), size]);
};

// ---------------------------------------------------------------- what doesn't fit (runs in the page)

/** Every problem in `scope` (the panel on top, or the whole page), each as one line. */
function misfits({ scope, touch }) {
  const SLACK = 2;
  const W = document.documentElement.clientWidth;
  const H = window.innerHeight;
  const out = new Set();
  const root = document.querySelector(scope);
  if (!root) return [`nothing matches ${scope}`];
  const name = (el) => `<${el.tagName.toLowerCase()}> “${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}”`;
  const visible = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest(".excalidraw, option, [data-visible=false]");

  const wide = document.scrollingElement.scrollWidth - W;
  if (wide > 1) out.add(`the page scrolls sideways by ${wide}px`);

  // The part of an element that its clipping and scrolling parents let through.
  const clip = (el) => {
    const c = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      const r = p.getBoundingClientRect();
      if (s.overflowX !== "visible") { c.l = Math.max(c.l, r.left); c.r = Math.min(c.r, r.right); }
      if (s.overflowY !== "visible") { c.t = Math.max(c.t, r.top); c.b = Math.min(c.b, r.bottom); }
      if (s.position === "fixed") break;
    }
    return c;
  };
  const scrollsSideways = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return true;
    return false;
  };

  window.scrollTo(0, 0);
  const texts = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent.trim() || !visible(el)) continue;
    const c = clip(el);
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 1) continue;
      if (!scrollsSideways(el)) {
        if ((r.right > c.r + SLACK || r.left < c.l - SLACK) && getComputedStyle(el).textOverflow !== "ellipsis") out.add(`cut: ${name(el)}`);
        if (Math.min(r.right, c.r) > W + 1 || Math.max(r.left, c.l) < -1) out.add(`past the window's side: ${name(el)}`);
      }
      const box = { el, l: Math.max(r.left, c.l), t: Math.max(r.top, c.t), r: Math.min(r.right, c.r), b: Math.min(r.bottom, c.b) };
      if (box.r - box.l < 1 || box.b - box.t < 1) continue;
      // The letters are lower than their line.
      const lead = (box.b - box.t) * 0.2;
      texts.push({ ...box, t: box.t + lead, b: box.b - lead });
    }
  }
  // The bar for picking a group and the control bar float over cards on purpose; the cards scroll out from under them.
  const floats = (el) => el.closest("form, [class*=_bar_]") !== null;
  texts.sort((a, b) => a.t - b.t);
  texts.forEach((a, i) => {
    for (let j = i + 1; j < texts.length && texts[j].t < a.b; j++) {
      const b = texts[j];
      if (a.el === b.el || floats(a.el) !== floats(b.el)) continue;
      if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > SLACK && Math.min(a.b, b.b) - Math.max(a.t, b.t) > SLACK) out.add(`text over text: ${name(a.el)} and ${name(b.el)}`);
    }
  });

  // The version covers nothing: no card or control under it, at the top of the page or at its end.
  const version = [...document.querySelectorAll("div[title*='built']")].find(visible);
  if (version && scope === "#root") {
    for (const end of [0, document.scrollingElement.scrollHeight]) {
      window.scrollTo(0, end);
      const v = version.getBoundingClientRect();
      for (const el of root.querySelectorAll("button, input, select, summary, kbd, dd")) {
        const r = el.getBoundingClientRect();
        if (visible(el) && v.top < H && Math.min(r.right, v.right) - Math.max(r.left, v.left) > 1 && Math.min(r.bottom, v.bottom) - Math.max(r.top, v.top) > 1) out.add(`the version is over ${name(el)}`);
      }
    }
  }

  // Every control can be scrolled to, and the mouse reaches it there.
  for (const el of root.querySelectorAll("button, input:not([type=file]), select, summary, textarea, dd")) {
    if (!visible(el)) continue;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) out.add(`squashed to ${Math.round(r.width)} x ${Math.round(r.height)}: ${name(el)}`);
    if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) {
      // A card taller than a low window is still reachable.
      if (r.left < -1 || r.right > W + 1 || r.height < H) { out.add(`out of reach: ${name(el)}`); continue; }
    }
    const hit = document.elementFromPoint((r.left + r.right) / 2, (Math.max(0, r.top) + Math.min(H, r.bottom)) / 2);
    if (!hit || !(el.contains(hit) || hit.contains(el))) out.add(`covered by ${hit ? name(hit) : "nothing"}: ${name(el)}`);
    if (touch && (r.width < 39.5 || r.height < 39.5) && el.type !== "range" && el.tagName !== "DD") out.add(`too small for a finger, ${Math.round(r.width)} x ${Math.round(r.height)}: ${name(el)}`);
  }
  window.scrollTo(0, 0);
  return [...out];
}

/**
 * Whether the slide (a drawing twice as wide as it's tall) is whole between the
 * masks, with no control over it. Reads the drawing's own pixels.
 */
function slideProblems() {
  const canvas = document.querySelector("canvas.excalidraw__canvas.static");
  const scale = canvas.width / canvas.getBoundingClientRect().width;
  const masks = [...document.querySelectorAll("div[class*=mask]")].map((m) => m.getBoundingClientRect());
  if (masks.length !== 2) return ["the slide's masks are missing"];
  const top = Math.ceil(Math.min(...masks.map((m) => m.bottom)));
  const bottom = Math.floor(Math.max(...masks.map((m) => m.top)));
  const { width } = canvas;
  const height = Math.floor((bottom - top) * scale);
  if (height < 20) return [`no room is left for the slide (${bottom - top}px)`];
  const px = canvas.getContext("2d").getImageData(0, Math.ceil(top * scale), width, height).data;
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
  for (let i = 0; i < px.length; i += 4) {
    // The drawing is blue on a grey background.
    if (Math.abs(px[i] - px[i + 2]) < 25) continue;
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return ["the slide isn't on the screen"];
  const box = { l: x0 / scale, r: x1 / scale, t: top + y0 / scale, b: top + y1 / scale };
  const out = [];
  const ratio = (box.r - box.l) / (box.b - box.t);
  if (Math.abs(ratio - 2) > 0.06) out.push(`the slide is cut (it shows ${Math.round(box.r - box.l)} x ${Math.round(box.b - box.t)}, not 2 to 1)`);
  for (const el of document.querySelectorAll("button, nav")) {
    if (el.closest(".excalidraw, [data-testid=added]") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = el.getBoundingClientRect();
    if (Math.min(r.right, box.r) - Math.max(r.left, box.l) > 1 && Math.min(r.bottom, bottom) - Math.max(r.top, top) > 1) {
      out.push(`a control is over the slide: “${el.getAttribute("aria-label") ?? el.textContent}”`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- walking the sizes

/** Checks the screen as it is now at every size. `scope` is the panel on top, when one covers the rest. */
async function walk(page, screen, { scope = "#root", slide = false, touch = false, sizes = [...OWNER, ...OTHERS] } = {}) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    // Two frames for the layout and the camera, and the fades (300 ms at most) where a picture is wanted.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))));
    const found = await page.evaluate(misfits, { scope, touch });
    if (slide) found.push(...(await page.evaluate(slideProblems)));
    checks++;
    for (const what of found) problem(screen, what, `${width}x${height}`);
    if (SHOTS && OWNER.some(([w, h]) => w === width && h === height)) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(SHOTS, `${screen.replace(/\W+/g, "-")}-${width}.png`) });
    }
  }
  await page.setViewportSize({ width: 1280, height: 890 });
  await page.waitForTimeout(200);
}

// ---------------------------------------------------------------- throwaway boards

const element = (id, type, x, y, width, height, more = {}) => ({
  id, type, x, y, width, height, angle: 0, strokeColor: "#1971c2", backgroundColor: "#1971c2", fillStyle: "solid",
  strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, ...more,
});
const file = (elements) =>
  JSON.stringify({ type: "excalidraw", version: 2, source: "e2e", elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} });
/** Pages one under the other, each a blue block twice as wide as it's tall. */
const PAGES = 12;
const BOARD = file(Array.from({ length: PAGES }, (_, i) => element(`r${i}`, "rectangle", 0, i * 1100, 1800, 900)));
const NAMED = file(
  Array.from({ length: PAGES }, (_, i) => [
    element(`f${i}`, "frame", 0, i * 1100, 1800, 900, { name: `${i + 1}. A rather long name for one page of a talk`, backgroundColor: "transparent" }),
    element(`r${i}`, "rectangle", 0, i * 1100, 1800, 900, { frameId: `f${i}` }),
  ]).flat(),
);

const browser = await chromium.launch({ channel: "msedge" });
const errors = [];

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 890 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector(VERSION);
  return { context, page };
}

async function drop(page, name, bytes, ready) {
  await page.evaluate(([b64, name]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, cancelable: true }));
  }, [Buffer.from(bytes).toString("base64"), name]);
  await page.waitForSelector(ready, { timeout: 60_000 });
  await page.waitForTimeout(800);
}

/** Connects a folder in the browser's private storage: twelve boards, and a subfolder that plays as a group. */
async function connectFolder(page) {
  await page.evaluate(async (board) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("e2e-fit-boards", { create: true });
    const talk = await dir.getDirectoryHandle("A talk in two parts", { create: true });
    const put = async (folder, name) => {
      const out = await (await folder.getFileHandle(name, { create: true })).createWritable();
      await out.write(board);
      await out.close();
    };
    for (let i = 1; i <= 10; i++) await put(dir, `${i} a rather long board name that does not fit on a card.excalidraw`);
    for (const name of ["01 intro.excalidraw", "02 the rest.excalidraw"]) await put(talk, name);
    window.showDirectoryPicker = async () => dir;
  }, BOARD);
  await page.getByRole("button", { name: "Connect folder" }).first().click();
  await page.locator("main ol button img").first().waitFor({ timeout: 30_000 });
}

/** Everything the library shows. */
async function library() {
  const { context, page } = await open();
  await walk(page, "library, nothing connected");
  await connectFolder(page);
  await walk(page, "library, asking about the save file");
  await page.getByRole("button", { name: "No thanks" }).click();
  await walk(page, "library");
  await page.getByText("Keyboard shortcuts").click();
  await walk(page, "library, shortcuts open");
  await page.getByText("Keyboard shortcuts").click();
  await page.getByRole("button", { name: "New group" }).click();
  await page.locator("main ol button").nth(0).click();
  await page.locator("main ol button").nth(1).click();
  await walk(page, "library, picking a group");
  await page.getByLabel("Group name").fill("A group with a rather long name that does not fit on a card");
  await page.getByRole("button", { name: "Save group" }).click();
  await page.locator("main ol").first().locator("li").last().hover();
  await walk(page, "library with groups");
  // A board that isn't there: the message above the boards.
  await page.goto(`${BASE}/view/${encodeURIComponent("e2e-fit-boards/a board that was moved or renamed a while ago.excalidraw")}`);
  await page.getByRole("alert").waitFor();
  await walk(page, "library, board not found");
  await context.close();
}

/** Everything a board shows while it's presented. */
async function board() {
  const { context, page } = await open();
  await drop(page, "e2e-fit.excalidraw", BOARD, `text=1 / ${PAGES}`);
  await page.keyboard.press("End");
  await walk(page, "slide", { slide: true });
  await page.getByRole("button", { name: /zoom in/i }).click();
  await walk(page, "slide, zoomed in");
  await page.getByTitle("Whole page").or(page.getByRole("button", { name: "Zoom out" })).first().click();

  await page.keyboard.press("?");
  await walk(page, "shortcuts over a slide", { scope: "[role=dialog]" });
  await page.keyboard.press("Escape");

  // A selection in the middle, and one that is the whole page (so its buttons sit near the top).
  await page.keyboard.press("v");
  if (!(await page.locator("button[data-active=true][aria-label^=Select]").count())) await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await page.getByText("1 selected").waitFor();
  await walk(page, "a selection's buttons", { scope: "[class*=_layer_] [class*=_actions_]" });
  await page.keyboard.press("Escape");

  await page.keyboard.press("t");
  await page.mouse.click(600, 400);
  await page.keyboard.type("Added by e2e");
  await page.keyboard.press("Enter");
  await page.getByText("Unsaved changes").waitFor();
  await page.waitForTimeout(3500);
  await walk(page, "slide with unsaved changes", { slide: true });
  await page.getByRole("button", { name: "Save changes" }).click();
  await walk(page, "are you sure?", { scope: "[role=alertdialog]" });
  await page.keyboard.press("Escape");
  // The added text itself lies on the slide; nothing else may.
  await page.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();

  await page.keyboard.press("w");
  await walk(page, "whole board", { scope: "[role=dialog] [class*=_toolbar_]" });
  const cut = page.locator("[class*=_cut_]").last();
  const c = await cut.boundingBox();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await page.getByText(/Your cuts · not saved/).waitFor();
  await walk(page, "whole board, cuts moved", { scope: "[role=dialog] [class*=_toolbar_]" });
  await walk(page, "whole board, its hint", { scope: "[role=dialog] [class*=_hint_]" });
  await context.close();
}

/** Pages with long names, and every page at once. */
async function namedBoard() {
  const { context, page } = await open();
  await drop(page, "e2e-fit-named.excalidraw", NAMED, `text=1 / ${PAGES}`);
  await page.keyboard.press("End");
  await walk(page, "slide with a page name", { slide: true });
  await page.keyboard.press("g");
  await page.locator("[class*=frame] img").first().waitFor({ timeout: 30_000 });
  await walk(page, "all pages");
  await context.close();
}

/** A workbook: the controls along the top, the sheet tabs along the bottom. */
async function workbook() {
  const { context, page } = await open();
  await drop(page, "e2e-fit.xlsx", readFileSync(WORKBOOK), 'nav[aria-label="Sheets"]');
  await page.waitForTimeout(8500);
  await walk(page, "workbook");
  const last = page.locator('nav[aria-label="Sheets"] button').last();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.keyboard.press("End");
  await page.waitForTimeout(400);
  const b = await last.boundingBox();
  checks++;
  if (b.x < -1 || b.x + b.width > 361) problem("workbook", "the open sheet's tab is off the screen", "360x640");
  await context.close();
}

/** On a touch screen everything tapped is big enough for a finger. */
async function phone() {
  const options = { touch: true, sizes: [[390, 870], [768, 870]] };
  const { context, page } = await open({ hasTouch: true, isMobile: true });
  await walk(page, "touch: library, nothing connected", options);
  await connectFolder(page);
  await page.getByRole("button", { name: "No thanks" }).click();
  await walk(page, "touch: library", options);
  await drop(page, "e2e-fit.excalidraw", BOARD, `text=1 / ${PAGES}`);
  await walk(page, "touch: slide", { ...options, slide: true });
  await page.keyboard.press("w");
  await walk(page, "touch: whole board", { ...options, scope: "[role=dialog] [class*=_toolbar_]" });
  await context.close();
}

const parts = { library, board, namedBoard, workbook, phone };
const ended = await Promise.allSettled(Object.values(parts).map((run) => run()));
await browser.close();

ended.forEach((r, i) => r.status === "rejected" && problem(Object.keys(parts)[i], `stopped: ${r.reason.message}`, "-"));
for (const e of errors) problem("page error", e, "-");
for (const [what, sizes] of failures) console.log(`FAIL ${what}\n       at ${sizes.join(", ")}`);
console.log(failures.size ? `\n${failures.size} problem(s) in ${checks} checks` : `ok   every screen fits at every size (${checks} checks)\n\nAll checks passed`);
process.exit(failures.size ? 1 : 0);
