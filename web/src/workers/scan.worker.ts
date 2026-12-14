// Entry point of the scan worker. All hashing and lookups run here, off the
// page's main thread, so the UI stays responsive on multi-gigabyte files.

import { EngineError, loadEngine } from '../core/engine';
import type { WorkerResponse } from '../scan/protocol';
import { createHandler } from './handler';

// The DOM and WebWorker type libraries conflict, so the few members of the
// worker global used here are declared directly.
interface WorkerScope {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = globalThis as unknown as WorkerScope;

const post = (message: WorkerResponse, transfer: Transferable[] = []): void => {
  scope.postMessage(message, transfer);
};

// Requests that arrive while WebAssembly is still compiling wait here.
const early: unknown[] = [];
let handle: ((data: unknown) => void) | null = null;

scope.addEventListener('message', (event) => {
  if (handle === null) {
    early.push(event.data);
  } else {
    handle(event.data);
  }
});

loadEngine().then(
  (engine) => {
    const ready = createHandler(engine, post);
    handle = ready;
    post({ type: 'ready', abiVersion: engine.abiVersion, dbFormatVersion: engine.dbFormatVersion });
    for (const data of early.splice(0)) {
      ready(data);
    }
  },
  (error: unknown) => {
    post({ type: 'fatal', code: error instanceof EngineError ? error.code : 'wasm_load_failed' });
  },
);
