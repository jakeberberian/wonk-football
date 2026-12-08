'use client';

import { useEffect, useState } from 'react';

const LOADED = process.env.NEXT_PUBLIC_BUILD_ID ?? 'local';
const EVERY_MS = 5 * 60 * 1000;

/** True when the live deploy is a different one than the page was loaded from. Unknown ids never count. */
export function isNewer(loaded: string, live: unknown): boolean {
  return typeof live === 'string' && live !== '' && loaded !== 'local' && live !== 'local' && live !== loaded;
}

/**
 * A phone keeps the old version of the site in its cache after a deploy. This checks the live version when you
 * come back to the tab and every few minutes, and offers a refresh when it has changed.
 */
export function NewVersion() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (LOADED === 'local') return;
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const { id } = (await res.json()) as { id?: unknown };
        if (!stopped && isNewer(LOADED, id)) setReady(true);
      } catch {
        // Offline or a blip. The next check will try again.
      }
    };
    const onShow = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const timer = window.setInterval(check, EVERY_MS);
    document.addEventListener('visibilitychange', onShow);
    void check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);

  if (!ready) return null;
  return (
    <div
      role="status"
      data-new-version
      className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-md items-center gap-3 rounded-xl border border-accent bg-card p-3 shadow-2xl shadow-black/70"
    >
      <p className="min-w-0 flex-1 text-sm font-semibold">A new version is ready.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-10 shrink-0 rounded-full bg-accent px-4 text-sm font-extrabold text-page"
      >
        Refresh
      </button>
    </div>
  );
}
