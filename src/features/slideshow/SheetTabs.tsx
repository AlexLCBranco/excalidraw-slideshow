import { useEffect, useRef } from "react";

import type { SheetTab } from "../../domain/sheetPages";
import styles from "./SheetTabs.module.css";
import { useElementSize } from "./useElementSize";

interface Props {
  tabs: readonly SheetTab[];
  /** The sheet being shown. */
  current: number;
  onPick: (tab: SheetTab) => void;
}

/** A workbook's sheets, like Excel's tabs: click one to jump to its first page. The wheel moves along them when they don't all fit. */
export function SheetTabs({ tabs, current, onPick }: Props) {
  const open = useRef<HTMLButtonElement>(null);
  const [ref, { width }] = useElementSize();
  // The open sheet's tab stays in view, also when the window gets narrower.
  useEffect(() => {
    open.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, width]);

  return (
    <nav
      ref={ref}
      onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}
      className={styles.tabs}
      aria-label="Sheets"
      // Keep focus off the tabs, so Space and Enter stay slideshow keys.
      onMouseDown={(e) => e.preventDefault()}
    >
      {tabs.map((tab, i) => (
        <button
          key={tab.firstPage}
          ref={i === current ? open : undefined}
          className={styles.tab}
          data-active={i === current}
          aria-current={i === current ? "page" : undefined}
          onClick={() => onPick(tab)}
        >
          {tab.name}
        </button>
      ))}
    </nav>
  );
}
