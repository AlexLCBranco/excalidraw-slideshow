import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { folderGroups, pickedGroups } from "../../lib/groups";
import { type BoardEntry, hasAccess, idWithin, scanSource } from "../../lib/library";
import {
  loadBoardList,
  loadGroups,
  loadRemovedGroups,
  loadSources,
  type SavedGroup,
  type Source,
  saveBoardList,
  saveGroups,
  saveRemovedGroups,
  saveSources,
} from "../../lib/storage";
import { useFolderSave } from "./useFolderSave";

/**
 * "loading": reading what was connected before.
 * "blocked": the browser wants a click before reading some sources again. Their
 *   boards from last visit are listed meanwhile, and open with a click on their card.
 * "ready": entries are listed (possibly none).
 */
export type LibraryState = "loading" | "blocked" | "ready";

/**
 * The connected folders and files, every board found in them, and the groups
 * of boards (see lib/groups.ts). The list is refreshed whenever the window
 * comes back into focus, so boards saved from excalidraw.com in the meantime
 * show up.
 */
export function useLibrary() {
  const [sources, setSources] = useState<Source[]>([]);
  const [entries, setEntries] = useState<BoardEntry[]>([]);
  const [state, setState] = useState<LibraryState>("loading");
  const [saved, setSaved] = useState(loadGroups);
  const groups = useMemo(() => [...pickedGroups(saved, entries), ...folderGroups(entries)], [saved, entries]);
  // The latest list, as a promise: `add` can be called (say, for a file opened
  // from Explorer) before the saved list has loaded, and must not overwrite it.
  const latest = useRef<Promise<Source[]> | null>(null);
  latest.current ??= loadSources();

  const refresh = useCallback(async (list: Source[], ask = false) => {
    // One at a time: the browser shows one permission prompt per source.
    const allowed: boolean[] = [];
    for (const s of list) allowed.push(await hasAccess(s, ask));
    const remembered = await loadBoardList<BoardEntry>();
    // A source that can't be read right now keeps last visit's list; a board
    // that is really gone fails to open and can be disconnected with its ×.
    const found = await Promise.all(
      list.map(async (s, i) => (allowed[i] && (await scanSource(s))) || lastSeen(s, remembered)),
    );
    // Two sources with the same name and path would clash in the address bar; keep one.
    const all = [...new Map(found.flat().map((e) => [e.id, e])).values()];
    setEntries(all);
    void saveBoardList(all);
    setState(allowed.every(Boolean) ? "ready" : "blocked");
  }, []);

  // Folders that keep a save file: what it brought back shows straight away.
  const folderSave = useFolderSave(sources, entries, (result) => {
    if (result.groupsChanged) setSaved(loadGroups());
    if (result.browserChanged) setEntries((list) => list.map((e) => ({ ...e })));
  });

  useEffect(() => {
    void latest.current?.then((list) => {
      setSources(list);
      void refresh(list);
    });
  }, [refresh]);

  useEffect(() => {
    const onFocus = () => state !== "loading" && void refresh(sources);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, sources, state]);

  const update = useCallback(
    (next: Source[]) => {
      latest.current = Promise.resolve(next);
      setSources(next);
      void saveSources(next);
      void refresh(next);
    },
    [refresh],
  );

  /**
   * Adds a folder or file, unless the library already covers it. A new folder
   * replaces anything already connected inside it. Returns the id the source
   * (for a file) is listed under.
   */
  const add = useCallback(
    async (source: Source) => {
      const current = (await latest.current) ?? [];
      const existing = await idWithin(current, source);
      if (existing !== null) return existing;
      const inside = await Promise.all(current.map((s) => idWithin([source], s)));
      update([...current.filter((_, i) => inside[i] === null), source]);
      return source.name;
    },
    [update],
  );

  const remove = useCallback((source: Source) => update(sources.filter((s) => s !== source)), [sources, update]);

  /** Must run from a click: the browser only shows its permission prompt then. */
  const allowAccess = useCallback(() => refresh(sources, true), [refresh, sources]);

  const changeGroups = useCallback((change: (list: SavedGroup[]) => SavedGroup[]) => {
    setSaved((list) => {
      const next = change(list);
      saveGroups(next);
      return next;
    });
  }, []);

  /** Adds a hand-made group, or replaces the one with the same id. */
  const saveGroup = useCallback(
    (saving: SavedGroup) => {
      const group = { ...saving, changed: Date.now() };
      changeGroups((list) =>
        list.some((g) => g.id === group.id) ? list.map((g) => (g.id === group.id ? group : g)) : [group, ...list],
      );
    },
    [changeGroups],
  );

  const removeGroup = useCallback(
    (id: string) => {
      // Noted as deleted, so a folder's save file doesn't bring it back.
      const gone = saved.find((g) => g.id === id);
      if (gone) {
        const note = { id, name: gone.name, boardIds: gone.boardIds, changed: Date.now(), removed: true as const };
        saveRemovedGroups([...loadRemovedGroups().filter((g) => g.id !== id), note]);
      }
      changeGroups((list) => list.filter((g) => g.id !== id));
    },
    [changeGroups, saved],
  );

  return {
    sources,
    entries,
    groups,
    state,
    add,
    remove,
    allowAccess,
    saveGroup,
    removeGroup,
    folderSave: folderSave.status,
    allowFolderSave: folderSave.allow,
    declineFolderSave: folderSave.decline,
  };
}

/**
 * A source's boards as last listed, for while the browser won't let the app
 * read it. A file needs no list: it is its own board (size and date unknown).
 */
function lastSeen(source: Source, remembered: readonly BoardEntry[]): BoardEntry[] {
  const inside = remembered.filter((e) => e.id === source.name || e.id.startsWith(source.name + "/"));
  if (inside.length || source.kind === "directory") return inside;
  return [{ id: source.name, name: source.name, folder: "", handle: source, size: NaN, lastModified: NaN }];
}
