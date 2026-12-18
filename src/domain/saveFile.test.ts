import { describe, expect, it } from "vitest";

import type { Addition } from "./additions";
import {
  type BoardSetup,
  emptySave,
  fromStored,
  groupUsesFolder,
  mergeFolder,
  mergeOne,
  olderCopyName,
  parseSave,
  pictureName,
  type SaveData,
  serializeSave,
  type StoredGroup,
  toStored,
} from "./saveFile";

const text: Addition = { kind: "text", id: "added:t1", x: 10, y: 20, text: "hi", fontSize: 35 };
const image: Addition = {
  kind: "image",
  id: "added:p1",
  x: 5,
  y: 6,
  width: 200,
  height: 100,
  dataURL: "data:image/png;base64,iVBOR",
  mimeType: "image/png",
};
const setup = (changed: number, over: Partial<BoardSetup> = {}): BoardSetup => ({
  changed,
  cuts: null,
  pageHeight: null,
  additions: [],
  ...over,
});
const group = (id: string, changed: number, over: Partial<StoredGroup> = {}): StoredGroup => ({
  id,
  name: "Talk",
  boardIds: ["Boards/a.excalidraw", "Boards/b.excalidraw"],
  changed,
  ...over,
});
const save = (over: Partial<SaveData> = {}): SaveData => ({ ...emptySave(), ...over });
const noSync = { setups: {}, groups: {} };

describe("the save file", () => {
  it("round-trips every kind of addition, cuts, page heights, last pages and groups", () => {
    const data = save({
      setups: {
        "a.excalidraw": setup(5, { cuts: [900, 2100], additions: [toStored(text), toStored(image)] }),
        "b.excalidraw": setup(6, { pageHeight: 1300 }),
      },
      visits: { "a.excalidraw": { lastPage: 3, lastOpened: 77 } },
      groups: [group("~g1", 8), group("~g2", 9, { removed: true })],
    });
    const back = parseSave(serializeSave(data, 1234));
    expect(back).toEqual({ ...data, savedAt: 1234 });
  });

  it("keeps a picture's bytes out of the json, naming a file instead", () => {
    const stored = toStored(image);
    expect(stored).not.toHaveProperty("dataURL");
    expect(stored).toMatchObject({ picture: "p1.png" });
    expect(serializeSave(save({ setups: { a: setup(1, { additions: [stored] }) } }))).not.toContain("base64");
    expect(fromStored(stored, image.dataURL)).toEqual(image);
    expect(fromStored(toStored(text), "")).toEqual(text);
  });

  it("names picture files safely for Windows", () => {
    expect(pictureName("added:k3x9ab", "image/jpeg")).toBe("k3x9ab.jpg");
    expect(pictureName("added:a:b/c", "image/svg+xml")).toBe("a_b_c.svg");
    expect(pictureName("added:x", "")).toBe("x.bin");
    expect(olderCopyName(new Date(2026, 11, 8, 9, 5, 3))).toBe("2026-12-08 09-05-03.json");
  });

  it("still loads a file from an older version with parts missing, and skips what's broken", () => {
    const old = JSON.stringify({
      type: "excalidraw-slideshow-save",
      version: 1,
      setups: {
        "a.excalidraw": { cuts: [500] },
        "b.excalidraw": { additions: [{ kind: "text", id: "added:x", x: 1, y: 2, text: "ok", fontSize: 9 }, { kind: "text", id: "board-own", x: 1, y: 2, text: "no", fontSize: 9 }] },
        broken: 7,
      },
      groups: [{ id: "~g", boardIds: ["Boards/a.excalidraw", 4] }, { name: "no id" }],
    });
    expect(parseSave(old)).toEqual({
      savedAt: 0,
      setups: {
        "a.excalidraw": setup(0, { cuts: [500] }),
        "b.excalidraw": setup(0, { additions: [{ kind: "text", id: "added:x", x: 1, y: 2, text: "ok", fontSize: 9 }] }),
      },
      visits: {},
      groups: [{ id: "~g", name: "", boardIds: ["Boards/a.excalidraw"], changed: 0 }],
    });
    // A later version's file: what this version knows still loads.
    expect(parseSave(JSON.stringify({ type: "excalidraw-slideshow-save", version: 9, setups: { a: { pageHeight: 800, more: 1 } } }))?.setups.a.pageHeight).toBe(800);
  });

  it("refuses anything that isn't a save file", () => {
    expect(parseSave("not json")).toBeNull();
    expect(parseSave(JSON.stringify({ type: "excalidraw", elements: [] }))).toBeNull();
    expect(parseSave("[]")).toBeNull();
  });

  it("knows which hand-made groups use a folder's boards", () => {
    expect(groupUsesFolder(["Boards/a.excalidraw"], "Boards")).toBe(true);
    expect(groupUsesFolder(["Boards2/a.excalidraw", "Other/b.excalidraw"], "Boards")).toBe(false);
  });
});

describe("merging the browser with the file", () => {
  const same = (a: BoardSetup, b: BoardSetup) => JSON.stringify(a.cuts) === JSON.stringify(b.cuts);

  it("takes whichever side has something, with no question", () => {
    expect(mergeOne(null, setup(1), undefined, same)).toEqual({ keep: setup(1), older: null });
    expect(mergeOne(setup(1), null, undefined, same)).toEqual({ keep: setup(1), older: null });
  });

  it("takes a change from either side as it is when the other hasn't changed since they last agreed", () => {
    const was = 10;
    const browserChanged = mergeOne(setup(20, { cuts: [1] }), setup(was, { cuts: [2] }), was, same);
    expect(browserChanged).toEqual({ keep: setup(20, { cuts: [1] }), older: null });
    const fileChanged = mergeOne(setup(was, { cuts: [1] }), setup(30, { cuts: [2] }), was, same);
    expect(fileChanged).toEqual({ keep: setup(30, { cuts: [2] }), older: null });
  });

  it("keeps the newer when both changed, and hands back the older rather than lose it", () => {
    const browser = setup(40, { cuts: [1] });
    const file = setup(30, { cuts: [2] });
    expect(mergeOne(browser, file, 10, same)).toEqual({ keep: browser, older: file });
    expect(mergeOne(file, browser, undefined, same)).toEqual({ keep: browser, older: file });
  });

  it("a cleared browser gets everything back from the file", () => {
    const file = save({
      setups: { "a.excalidraw": setup(5, { cuts: [900], additions: [toStored(text)] }) },
      visits: { "a.excalidraw": { lastPage: 2, lastOpened: 50 } },
      groups: [group("~g", 7)],
    });
    const m = mergeFolder(emptySave(), file, noSync);
    expect(m.save.setups).toEqual(file.setups);
    expect(m.save.visits).toEqual(file.visits);
    expect(m.save.groups).toEqual(file.groups);
    expect(m.toBrowser).toEqual({ setups: ["a.excalidraw"], visits: ["a.excalidraw"], groups: ["~g"] });
    expect(m.older).toBeNull();
    expect(m.fileChanged).toBe(false);
  });

  it("a first save writes everything the browser has, and changes nothing in the browser", () => {
    const browser = save({ setups: { "a.excalidraw": setup(0, { pageHeight: 1200 }) }, groups: [group("~g", 3)] });
    const m = mergeFolder(browser, emptySave(), noSync);
    expect(m.fileChanged).toBe(true);
    expect(m.save.setups).toEqual(browser.setups);
    expect(m.toBrowser).toEqual({ setups: [], visits: [], groups: [] });
  });

  it("nothing to do when both already agree", () => {
    const both = save({ setups: { a: setup(5, { cuts: [1] }) }, visits: { a: { lastPage: 1, lastOpened: 9 } }, groups: [group("~g", 3)] });
    const m = mergeFolder(both, structuredClone(both), { setups: { a: 5 }, groups: { "~g": 3 } });
    expect(m.fileChanged).toBe(false);
    expect(m.toBrowser).toEqual({ setups: [], visits: [], groups: [] });
    expect(m.older).toBeNull();
  });

  it("loses nothing in a real conflict: the newer is kept, the older goes in the dated copy", () => {
    const browser = save({ setups: { a: setup(40, { cuts: [1] }) }, groups: [group("~g", 50, { name: "Mine" })] });
    const file = save({ setups: { a: setup(30, { cuts: [2] }) }, groups: [group("~g", 60, { name: "Theirs" })] });
    const m = mergeFolder(browser, file, { setups: { a: 10 }, groups: { "~g": 10 } });
    expect(m.save.setups.a).toEqual(browser.setups.a);
    expect(m.save.groups).toEqual(file.groups);
    expect(m.older).toEqual({ ...emptySave(), setups: { a: file.setups.a }, groups: browser.groups });
    expect(m.fileChanged).toBe(true);
    expect(m.toBrowser.groups).toEqual(["~g"]);
    expect(m.synced).toEqual({ setups: { a: 40 }, groups: { "~g": 60 } });
  });

  it("a group deleted in the browser stays deleted, and isn't a conflict", () => {
    const browser = save({ groups: [group("~g", 20, { removed: true })] });
    const file = save({ groups: [group("~g", 10)] });
    const m = mergeFolder(browser, file, { setups: {}, groups: { "~g": 10 } });
    expect(m.save.groups).toEqual(browser.groups);
    expect(m.older).toBeNull();
    expect(m.toBrowser.groups).toEqual([]);
  });

  it("an emptied setup (everything removed and saved) is kept, not refilled from the file", () => {
    const browser = save({ setups: { a: setup(20) } });
    const file = save({ setups: { a: setup(10, { additions: [toStored(text)] }) } });
    const m = mergeFolder(browser, file, { setups: { a: 10 }, groups: {} });
    expect(m.save.setups.a).toEqual(setup(20));
    expect(m.fileChanged).toBe(true);
  });

  it("the last page follows whichever side opened the board last", () => {
    const browser = save({ visits: { a: { lastPage: 1, lastOpened: 10 }, b: { lastPage: 4, lastOpened: 90 } } });
    const file = save({ visits: { a: { lastPage: 6, lastOpened: 50 }, b: { lastPage: 0, lastOpened: 5 } } });
    const m = mergeFolder(browser, file, noSync);
    expect(m.save.visits).toEqual({ a: { lastPage: 6, lastOpened: 50 }, b: { lastPage: 4, lastOpened: 90 } });
    expect(m.toBrowser.visits).toEqual(["a"]);
    expect(m.fileChanged).toBe(true);
    expect(m.older).toBeNull();
  });
});
