import { computeSnapshot, type SimulationRequest, type SimulationResponse } from '../lib/snapshot';

// Typed locally so the project doesn't need the "webworker" lib, which clashes with "dom".
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SimulationRequest>) => void) | null;
  postMessage: (message: SimulationResponse) => void;
};

scope.onmessage = (event) => {
  const { requestId, input } = event.data;
  scope.postMessage({ requestId, snapshot: computeSnapshot(input) });
};
