import { useCallback, useState } from "react";

/** An element's size on screen, kept up to date. Zero until it's first drawn. The ref goes on the element. */
export function useElementSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ width: el.offsetWidth, height: el.offsetHeight }));
    observer.observe(el, { box: "border-box" });
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}
