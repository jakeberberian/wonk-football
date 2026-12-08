'use client';

import { useEffect, useState } from 'react';

/** How many separate visits have been counted on this device, and the visits it is shown on. */
const VISITS_KEY = 'wonk-install-visits';
const COUNTED_KEY = 'wonk-install-counted';
const CLOSED_KEY = 'wonk-install-closed';
export const SHOWN_VISITS = 3;

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
}

type Kind = 'ios' | 'android' | 'other';

function platform(): Kind {
  const ua = window.navigator.userAgent;
  // iPadOS reports itself as a Mac with a touch screen.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

function ShareIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="inline size-5 align-text-bottom" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15V3M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

/**
 * Counts this visit once per browser session and says whether it is still one of the first few.
 * Closing the card only hides it for the rest of the visit. After the third visit it stays away.
 */
export function countVisit(storage: Pick<Storage, 'getItem' | 'setItem'>, session: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  let visits = Number(storage.getItem(VISITS_KEY)) || 0;
  if (!session.getItem(COUNTED_KEY)) {
    visits += 1;
    storage.setItem(VISITS_KEY, String(visits));
    session.setItem(COUNTED_KEY, '1');
  }
  return visits <= SHOWN_VISITS;
}

/** On a phone, a nudge to put the site on the Home Screen on the first few visits. */
export function InstallPrompt() {
  const [kind, setKind] = useState<Kind | null>(null);
  const [event, setEvent] = useState<InstallEvent | null>(null);

  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)').matches && window.matchMedia('(pointer: coarse)').matches;
    const installed =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!phone || installed) return;
    try {
      if (!countVisit(window.localStorage, window.sessionStorage)) return;
      if (window.sessionStorage.getItem(CLOSED_KEY)) return;
    } catch {
      // Storage can be blocked. Show it anyway.
    }
    const onInstall = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', onInstall);
    const timer = window.setTimeout(() => setKind(platform()), 8000);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', onInstall);
    };
  }, []);

  // Closing it only hides it for this visit. Installing it ends the nudges for good.
  const dismiss = (installed = false) => {
    setKind(null);
    try {
      window.sessionStorage.setItem(CLOSED_KEY, '1');
      if (installed) window.localStorage.setItem(VISITS_KEY, String(SHOWN_VISITS + 1));
    } catch {
      // It may show again next visit, which is fine.
    }
  };

  if (!kind) return null;
  return (
    <div
      role="dialog"
      aria-label="Add to Home Screen"
      data-install-prompt
      className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 rounded-2xl border border-line bg-card p-4 shadow-2xl shadow-black/70"
    >
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" width={44} height={44} className="size-11 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">Keep Wonk on your Home Screen</p>
          <p className="text-sm text-muted">Opens like an app, with no browser bars.</p>
        </div>
        <button type="button" aria-label="Close" onClick={() => dismiss()} className="-m-2 min-h-10 min-w-10">
          ✕
        </button>
      </div>
      {kind === 'ios' && (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
          <li>
            Tap the Share button <ShareIcon /> in Safari’s toolbar.
          </li>
          <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
          <li>Tap <b>Add</b>.</li>
        </ol>
      )}
      {kind === 'android' && (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
          <li>Tap the ⋮ menu in Chrome.</li>
          <li>Tap <b>Add to Home screen</b> or <b>Install app</b>.</li>
          <li>Tap <b>Add</b>.</li>
        </ol>
      )}
      {kind === 'other' && (
        <p className="mt-3 text-sm">Open your browser’s menu and choose <b>Add to Home Screen</b>.</p>
      )}
      <div className="mt-3 flex gap-2">
        {event && (
          <button
            type="button"
            onClick={async () => {
              await event.prompt();
              dismiss(true);
            }}
            className="min-h-11 flex-1 rounded-lg bg-accent text-sm font-extrabold text-page"
          >
            Install
          </button>
        )}
        <button type="button" onClick={() => dismiss()} className="min-h-11 flex-1 rounded-lg bg-raised text-sm font-semibold">
          Not now
        </button>
      </div>
    </div>
  );
}
