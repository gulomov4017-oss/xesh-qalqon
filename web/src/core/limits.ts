// Limits shared by the engine wrapper (worker) and the message protocol
// (page and worker). No WebAssembly import here: the page must never pull
// the engine into its own bundle. Values match core/include/xq/lab.h.

/** Digests returned with a trace (the real chains are far shorter). */
export const TRACE_CHAIN_LIMIT = 32;
/** Chain-length histogram slots: lengths 0..7 and "8 or more". */
export const HISTOGRAM_SLOTS = 9;
/** xq::lab::kMaxDemoWords, kMaxDemoWordBytes, kMaxCollisionBlocks. */
export const MAX_DEMO_WORDS = 64;
export const MAX_DEMO_WORD_BYTES = 64;
export const MAX_COLLISION_BLOCKS = 16;

/** Largest database file accepted (a 1.2M-entry database is ~43 MB). */
export const MAX_DB_BYTES = 256 * 1024 * 1024;
