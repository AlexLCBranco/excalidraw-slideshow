// End-to-end check of the save file kept in a connected folder, in headless Edge.
//
//   npm run e2e:folder                          against the live site
//   npm run e2e:folder -- http://localhost:5181 against `npm run build && npm run preview`
//
// The "folder" is a temporary one in the browser's private storage (OPFS),
// whose handles are real and writable here; the folder picker is stood in for
// to hand it over, as the owner's click would. Two throwaway boards made here
// (never the owner's). Checks: connecting asks once whether to keep a copy in
// the folder; adding text, a picture, cuts and a group writes
// slideshow-save.json and the picture's file; ←/→ are no slower while a save
// runs; after clearing the browser's storage and connecting the folder again,
// everything is back with no question; the board files' bytes never change;
// and with writing refused, the app works as before and says the folder isn't
// saved to. Each part runs in a fresh browser profile, so nothing outlives it.
import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "https://excalidraw-slideshow.vercel.app";
const VERSION = "text=/^v\\d+\\.\\d+\\.\\d+/";

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

/** Two pages, 1100 units apart, each with a rectangle. */
const rect = (id, y) => ({
  id, type: "rectangle", x: 0, y, width: 1600, height: 800, angle: 0, strokeColor: "#1e1e1e",
  backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0,
  opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1,
  isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
});
const BOARD = JSON.stringify({
  type: "excalidraw", version: 2, source: "e2e",
  elements: [rect("one", 0), rect("two", 1100)],
  appState: { viewBackgroundColor: "#ffffff" }, files: {},
});
const BOARDS = ["talk.excalidraw", "extra.excalidraw"];

const browser = await chromium.launch({ channel: "msedge" });

/** A fresh profile whose folder picker hands over the OPFS folder `folder`, plus `extra` set-up code. */
async function profile(folder, extra = () => {}) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await context.addInitScript((name) => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name);
  }, folder);
  await context.addInitScript(extra);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector(VERSION);
  // The folder, with the boards in it.
  await page.evaluate(async ({ folder, names, board }) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    for (const name of names) {
      const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await out.write(board);
      await out.close();
    }
  }, { folder, names: BOARDS, board: BOARD });
  return { context, page, errors };
}

/** What's in the folder: every file's path and text (pictures as their size). */
const folderFiles = (page, folder) =>
  page.evaluate(async (folder) => {
    const out = {};
    const walk = async (dir, path) => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === "directory") await walk(h, `${path}${name}/`);
        else {
          const f = await h.getFile();
          out[path + name] = f.type.startsWith("image/") || /\.(png|jpg)$/.test(name) ? f.size : await f.text();
        }
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(folder), "");
    return out;
  }, folder);

const counterText = (page) => page.locator("button", { hasText: /^\d+ \/ \d+$/ }).first().innerText();
// The boards section is the last one; the groups (whose names may contain a board's) come first.
const card = (page, name) => page.locator("main section").last().locator("ol button", { hasText: name }).first();
const added = (page) => page.locator('[data-testid="added"]').count();
const settle = (page) => page.waitForTimeout(350);

// ---------------------------------------------------------------- saving and restoring
{
  const FOLDER = "e2e-folder-save";
  const { context, page, errors } = await profile(FOLDER);
  const original = await folderFiles(page, FOLDER);

  await page.getByRole("button", { name: "Connect folder" }).first().click();
  await card(page, "talk").waitFor({ timeout: 15_000 });
  const ask = page.getByRole("region", { name: "Keep a copy in the folder" });
  check(await ask.isVisible(), "connecting a folder asks once whether to keep a copy of changes there");
  check((await ask.innerText()).includes("never changed"), "…saying in plain words that the boards are never changed");
  await ask.getByRole("button", { name: "Save in the folder" }).click();
  await page.getByText(/saved to the folder/).waitFor({ timeout: 10_000 });
  check(!(await ask.count()), "after saying yes, the question goes and the folder shows when it was saved");

  // A group of both boards, made by hand.
  await page.getByRole("button", { name: "New group" }).click();
  await card(page, "talk").click();
  await card(page, "extra").click();
  await page.getByLabel("Group name").fill("E2E talk");
  await page.getByRole("button", { name: "Save group" }).click();
  await page.getByText("E2E talk").waitFor();

  // Text and a big picture on the talk board, then cuts by hand.
  await card(page, "talk").click();
  await page.waitForSelector("text=1 / 2", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("t");
  await page.mouse.click(400, 300);
  await page.keyboard.type("Kept in the folder");
  await page.keyboard.press("Enter");
  // About 3 MB of noise, so writing it takes a while.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 900;
    const g = c.getContext("2d");
    const img = g.createImageData(900, 900);
    for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : Math.random() * 255;
    g.putImageData(img, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: "noise.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="added"]').length === 2);

  // ←/→ timing, with nothing being saved.
  const paging = async (times) => {
    const took = [];
    for (let i = 0; i < times; i++) {
      const before = await counterText(page);
      const t0 = Date.now();
      await page.keyboard.press(i % 2 ? "ArrowLeft" : "ArrowRight");
      await page.waitForFunction((b) => [...document.querySelectorAll("button")].some((x) => /^\d+ \/ \d+$/.test(x.innerText) && x.innerText !== b), before);
      took.push(Date.now() - t0);
      await page.waitForTimeout(60);
    }
    took.sort((a, b) => a - b);
    return took[Math.floor(took.length / 2)];
  };
  const calm = await paging(10);

  // Save the additions: the folder save starts a moment later; page through it meanwhile.
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
  await page.waitForSelector("text=Unsaved changes", { state: "detached" });
  const savedBefore = Date.now();
  await page.waitForTimeout(1300);
  const t0 = Date.now();
  const busy = await paging(16);
  const t1 = Date.now();
  const during = await page.evaluate(async (folder) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    try {
      return JSON.parse(await (await (await dir.getFileHandle("slideshow-save.json")).getFile()).text()).savedAt;
    } catch {
      return 0;
    }
  }, FOLDER);
  check(during >= savedBefore, "the additions were written to the folder by themselves, a moment after saving");
  check(during >= t0 - 500 && during <= t1 + 500, "…while ←/→ were being pressed");
  check(busy <= calm * 1.5 + 40, `←/→ are no slower while saving (median ${busy} ms, ${calm} ms without)`);

  await page.keyboard.press("w");
  await settle(page);
  const pageBox = await page.getByTitle("Go to page 1", { exact: true }).locator("..").boundingBox();
  await page.mouse.dblclick(pageBox.x + pageBox.width / 2, pageBox.y + pageBox.height / 2);
  await settle(page);
  await page.getByRole("button", { name: "Save" }).click();
  await settle(page);
  await page.getByRole("button", { name: "Done" }).click();
  await settle(page);
  check((await counterText(page)).endsWith("/ 3"), "a cut by hand makes three pages");
  await page.waitForTimeout(2500);

  const files = await folderFiles(page, FOLDER);
  const save = JSON.parse(files["slideshow-save.json"] ?? "{}");
  const talk = save.setups?.["talk.excalidraw"];
  check(talk?.additions?.some((a) => a.kind === "text" && a.text === "Kept in the folder"), "slideshow-save.json has the added text");
  const pic = talk?.additions?.find((a) => a.kind === "image");
  check(pic && files[`slideshow-save/${pic.picture}`] > 100_000, `…and the picture, as a file of its own (${pic?.picture})`);
  check(!(files["slideshow-save.json"] ?? "").includes("base64"), "…with no picture bytes inside the json");
  check(talk?.cuts?.length >= 1, "…the cuts made by hand");
  check(save.groups?.some((g) => g.name === "E2E talk"), "…and the group");
  check(BOARDS.every((b) => files[b] === original[b]), "the board files are byte for byte as they were");

  // Leave the board, then clear everything this browser keeps, as a new PC or cleared data would.
  await page.keyboard.press("Escape");
  await card(page, "talk").waitFor();
  await page.evaluate(() => {
    localStorage.clear();
    indexedDB.deleteDatabase("excalidraw-slideshow");
  });
  await page.goto("about:blank");
  await page.goto(BASE);
  await page.waitForSelector("text=Present your Excalidraw boards", { timeout: 15_000 });
  check(true, "with the browser's storage cleared, the library is empty");

  await page.getByRole("button", { name: "Connect folder" }).first().click();
  await card(page, "talk").waitFor({ timeout: 15_000 });
  await page.getByText("E2E talk").waitFor({ timeout: 10_000 }).catch(() => {});
  check(await page.getByText("E2E talk").isVisible(), "connected again: the group is back, with no question");
  check(!(await ask.count()), "…and no question about keeping a copy: the folder already has one");
  await card(page, "talk").click();
  await page.waitForSelector("text=/^\\d+ \\/ 3$/", { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(800);
  check((await counterText(page)).endsWith("/ 3"), "the cuts are back (three pages)");
  check((await added(page)) === 2, `the added text and picture are back (${await added(page)})`);
  await page.keyboard.press("Escape");
  await card(page, "talk").waitFor();

  const after = await folderFiles(page, FOLDER);
  check(BOARDS.every((b) => after[b] === original[b]), "the board files are still byte for byte as they were");
  check(!Object.keys(after).some((p) => p.startsWith("slideshow-save/older/")), "no conflict copy was needed");
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await context.close();
}

// ---------------------------------------------------------------- writing refused
{
  const FOLDER = "e2e-folder-refused";
  // The browser says no to writing, as when the owner clicks "Don't allow".
  const { context, page, errors } = await profile(FOLDER, () => {
    const query = FileSystemHandle.prototype.queryPermission;
    FileSystemHandle.prototype.queryPermission = async function (o) {
      return o?.mode === "readwrite" ? "prompt" : query.call(this, o);
    };
    FileSystemHandle.prototype.requestPermission = async function (o) {
      return o?.mode === "readwrite" ? "denied" : "granted";
    };
  });
  await page.getByRole("button", { name: "Connect folder" }).first().click();
  await card(page, "talk").waitFor({ timeout: 15_000 });
  await page.getByRole("region", { name: "Keep a copy in the folder" }).getByRole("button", { name: "Save in the folder" }).click();
  await page.getByText("not saved to the folder").waitFor({ timeout: 10_000 }).catch(() => {});
  check(await page.getByText("not saved to the folder").isVisible(), "with writing refused, a small note says the folder isn't saved to");

  await card(page, "talk").click();
  await page.waitForSelector("text=1 / 2", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("t");
  await page.mouse.click(400, 300);
  await page.keyboard.type("Browser only");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Saved in this browser").waitFor({ timeout: 5000 }).catch(() => {});
  check(await page.getByText("Saved in this browser").isVisible(), "…and saving still works, in this browser, as before");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  check((await counterText(page)) === "2 / 2", "…and → still pages");
  await page.waitForTimeout(2500);
  const files = await folderFiles(page, FOLDER);
  check(Object.keys(files).sort().join() === [...BOARDS].sort().join(), "nothing was written in the folder");
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await context.close();
}

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll folder save checks passed");
process.exit(failures ? 1 : 0);
