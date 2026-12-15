'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChallengeState } from '../lib/challenge';
import type { AdminPerson, BetFactRow, BookState, ExposureParlays, ExposurePick, OddsLogRow } from '../lib/book';

const TOKEN_KEY = 'wonk-book-token';
/** How often an open sportsbook checks for new lines and results. */
const REFRESH_MS = 30_000;

export interface Reply {
  ok?: boolean;
  error?: string;
  token?: string;
  signedOut?: boolean;
  unavailable?: boolean;
  people?: AdminPerson[];
  lines?: ExposurePick[];
  parlays?: ExposureParlays;
  log?: OddsLogRow[];
  bets?: BetFactRow[];
  challenge?: ChallengeState;
}

export type BookStatus = 'loading' | 'ready' | 'unavailable' | 'error';

function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be blocked. The sign-in then lasts until the page closes.
  }
}

async function send(action: string, payload: Record<string, unknown>): Promise<unknown> {
  try {
    const response = await fetch('/api/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
      cache: 'no-store',
    });
    return await response.json();
  } catch {
    return { error: 'No connection to the sportsbook. Try again.' };
  }
}

/** The sportsbook as the server sees it, plus the things a person can do. */
export function useBook(active = true) {
  const [state, setState] = useState<BookState | null>(null);
  const [status, setStatus] = useState<BookStatus>('loading');
  // undefined until the saved sign-in has been read.
  const token = useRef<string | null | undefined>(undefined);
  const latest = useRef(0);

  const currentToken = () => {
    if (token.current === undefined) token.current = readToken();
    return token.current ?? undefined;
  };

  const setToken = (next: string | null) => {
    token.current = next;
    writeToken(next);
  };

  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    const sent = currentToken();
    const reply = (await send('state', { token: sent })) as BookState & Reply;
    // A slower, older answer must not overwrite a newer one.
    if (turn !== latest.current) return;
    if (reply.unavailable) {
      setStatus('unavailable');
    } else if (reply.error || !reply.settings) {
      setStatus('error');
    } else {
      if (sent && !reply.me) setToken(null);
      setState(reply);
      setStatus('ready');
    }
  }, []);

  // Pages that don't use the sportsbook only check in once someone is signed in.
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const wanted = () => activeRef.current || currentToken() !== undefined;
    if (!wanted()) return;
    void refresh();
    const tick = () => {
      if (document.visibilityState === 'visible' && wanted()) void refresh();
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh, active]);

  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}): Promise<Reply> => {
      const reply = (await send(action, { ...payload, token: currentToken() })) as Reply;
      if (reply.signedOut) setToken(null);
      if (reply.token) setToken(reply.token);
      await refresh();
      return reply;
    },
    [refresh],
  );

  /** One request with the saved sign-in, without refreshing the sportsbook. */
  const ask = useCallback(async (action: string, payload: Record<string, unknown> = {}): Promise<Reply> => {
    const reply = (await send(action, { ...payload, token: currentToken() })) as Reply;
    if (reply.signedOut) {
      setToken(null);
      await refresh();
    }
    return reply;
  }, [refresh]);

  const signOut = useCallback(async () => {
    await send('logout', { token: currentToken() });
    setToken(null);
    await refresh();
  }, [refresh]);

  return { state, status, act, ask, signOut, refresh };
}
