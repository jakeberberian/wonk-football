'use client';

import { useEffect, useRef } from 'react';

/**
 * Runs `load` now and then every `ms` while the page is on screen. A hidden tab
 * stops asking, and asks once when it comes back, so an open but forgotten tab
 * costs the database nothing.
 */
export function usePolling(load: () => void | Promise<void>, ms = 30_000): void {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let last = 0;
    const run = () => {
      last = Date.now();
      void latest.current();
    };
    run();
    const tick = () => {
      if (document.visibilityState === 'visible') run();
    };
    const back = () => {
      // Coming back to the tab only reloads if the data is already a bit old.
      if (document.visibilityState === 'visible' && Date.now() - last > ms / 2) run();
    };
    const timer = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [ms]);
}
