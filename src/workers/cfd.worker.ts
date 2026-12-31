/// <reference lib="webworker" />
// CFD worker: runs the LBM solver off the main thread.
import { runLbm, type CfdDomain } from '../core/solvers/cfd';

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { type: string; domain?: CfdDomain; bodyPositions?: Float32Array };
  if (msg.type !== 'run' || !msg.domain || !msg.bodyPositions) return;
  try {
    const result = runLbm(
      msg.domain,
      msg.bodyPositions,
      (frac, dragN) => {
        (self as unknown as Worker).postMessage({ type: 'progress', frac, dragN });
      },
      () => cancelRequested,
    );
    (self as unknown as Worker).postMessage({ type: 'done', result });
  } catch (e) {
    (self as unknown as Worker).postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};

let cancelRequested = false;
self.addEventListener('message', (ev: MessageEvent) => {
  if ((ev.data as { type?: string })?.type === 'cancel') cancelRequested = true;
});
