'use client';

import { useCallback, useState } from 'react';
import type { CommishData } from '../lib/commish';
import type { Act } from '../components/book/Account';
import { usePolling } from './usePolling';

/** The one fetch behind the Commissioner's Lines and Ledger. It refreshes while the page is open. */
export function useCommish(act: Act, ms = 30_000): { data: CommishData | null; error: string; reload: () => Promise<void> } {
  const [data, setData] = useState<CommishData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const reply = (await act('commish')) as unknown as Partial<CommishData> & { error?: string };
    if (reply.error) setError(reply.error);
    else if (reply.bets && reply.people && reply.moves) {
      setError('');
      setData(reply as CommishData);
    }
  }, [act]);
  usePolling(load, ms);
  return { data, error, reload: load };
}
