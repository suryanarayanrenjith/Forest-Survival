/**
 * Bakery worker — builds supersampled ground-detail tiles off the main thread.
 * A 1024² tile is ~150–450 ms of work and ~25 MB of WebAssembly memory; here it
 * costs the frame nothing, and the memory goes away when bakery.ts terminates
 * the worker after its last job.
 */
import { instantiateBakery, runGroundDetail, type BakeryExports, type GroundDetailKindName } from './bakeryCore';

interface GroundJob {
  id: number;
  kind: GroundDetailKindName;
  scale: number;
}

let ready: Promise<BakeryExports> | null = null;

self.onmessage = async (e: MessageEvent<GroundJob>) => {
  const { id, kind, scale } = e.data;
  try {
    ready ??= instantiateBakery();
    const data = runGroundDetail(await ready, kind, scale);
    self.postMessage({ id, data }, { transfer: [data.buffer] });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
