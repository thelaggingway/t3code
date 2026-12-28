import { useEffect, useState } from "react";

/**
 * A stock element, tracked while mounted. ChatView replaces its header and composer overlay when
 * the thread changes and offers no slot, so they are watched for rather than read once.
 *
 * Fast path: while the matched element is still connected in the DOM, DOM mutations during
 * streaming tokens return in O(1) without running `document.querySelector`.
 */
export function useStockElement(selector: string | null): HTMLElement | null {
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!selector) {
      setElement(null);
      return;
    }
    let current: HTMLElement | null = document.querySelector<HTMLElement>(selector);
    setElement(current);

    let rafId = 0;
    const scheduleFind = () => {
      if (current && current.isConnected) return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const next = document.querySelector<HTMLElement>(selector);
        if (next !== current) {
          current = next;
          setElement(next);
        }
      });
    };

    const observer = new MutationObserver(scheduleFind);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [selector]);
  return element;
}
