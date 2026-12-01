'use client';

import { useEffect, useRef, useState } from 'react';
import {
  computeSnapshot,
  type SimulationInput,
  type SimulationRequest,
  type SimulationResponse,
  type Snapshot,
} from '../lib/snapshot';

/**
 * Runs the simulation in a Web Worker so taps stay instant. Only one run is in
 * flight at a time and newer inputs replace any queued one. Falls back to the
 * main thread if workers are unavailable. A null input does nothing.
 */
export function useSimulation(input: SimulationInput | null): Snapshot | null {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const sendRef = useRef<(next: SimulationInput) => void>(() => {});

  // Declared first so sendRef is ready before the input effect below runs.
  useEffect(() => {
    let worker: Worker | null = null;
    let busy = false;
    let queued: SimulationInput | null = null;
    let latest: SimulationInput | null = null;
    let requestId = 0;
    let fallbackTimer: number | undefined;

    const runOnMainThread = () => {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(() => {
        if (latest) setSnapshot(computeSnapshot(latest));
      }, 0);
    };

    const post = (next: SimulationInput) => {
      busy = true;
      const message: SimulationRequest = { requestId: ++requestId, input: next };
      worker?.postMessage(message);
    };

    try {
      worker = new Worker(new URL('../workers/simulation.worker.ts', import.meta.url));
      worker.onmessage = (event: MessageEvent<SimulationResponse>) => {
        busy = false;
        setSnapshot(event.data.snapshot);
        if (queued) {
          const next = queued;
          queued = null;
          post(next);
        }
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        runOnMainThread();
      };
    } catch {
      worker = null;
    }

    sendRef.current = (next) => {
      latest = next;
      if (!worker) runOnMainThread();
      else if (busy) queued = next;
      else post(next);
    };

    return () => {
      window.clearTimeout(fallbackTimer);
      worker?.terminate();
    };
  }, []);

  useEffect(() => {
    if (input) sendRef.current(input);
  }, [input]);

  return snapshot;
}
