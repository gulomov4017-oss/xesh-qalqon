# ADR 0005: Files are read in 4 MiB chunks, one chunk ahead

- Status: accepted (phase 2)

## Context

Files can be far larger than memory, so the worker reads each one in pieces
(`File.slice(start, end).arrayBuffer()`) and streams them through the C++
SHA-256. The chunk size decides throughput, memory use, how smooth progress
is and how quickly "cancel" takes effect.

## Measurements

256 MiB in-memory Blob, worker + WebAssembly, Chrome 159; best warm run of
two after one cold run (`npm run e2e:bench`). MB = 10^6 bytes.

| Chunk | Cold | Warm |
|---:|---:|---:|
| 64 KiB | 89 MB/s | 98 MB/s |
| 256 KiB | 104 MB/s | 110 MB/s |
| 1 MiB | 104 MB/s | 111 MB/s |
| **4 MiB** | 101 MB/s | **120 MB/s** |
| 16 MiB | 107 MB/s | 121 MB/s |

A real 512 MiB file picked from disk, 4 MiB chunks: 108 MB/s cold,
113 MB/s warm. In Node, where reading a Blob costs almost nothing, chunk
size barely matters (127–137 MB/s through `scanFile` from 64 KiB to 16 MiB).
The difference in the browser is therefore the cost per read: each
`arrayBuffer()` is a round trip to the browser's blob/file machinery.

## Decision

**4 MiB**, with one chunk read ahead: the browser fetches chunk *i + 1* while
C++ hashes chunk *i*.

- Throughput: on the plateau. 16 MiB adds ~1 %.
- Memory: at most two chunks are alive, 8 MiB, for any file size.
- Progress: a chunk takes ~35 ms at 120 MB/s; updates are throttled to one
  per 100 ms.
- Cancel: checked between chunks. Reads of in-memory data can finish as
  microtasks, which never give the event loop a turn, so a queued "cancel"
  message could wait until the whole file was done. The scan loop now
  yields a real task (a `MessageChannel` round trip, not clamped like
  `setTimeout(0)`) at least every 10 ms, between chunks and between files
  (a dropped folder can hold thousands of tiny files). Two unit tests, one
  big file and 3000 small ones, fail without it.

## Things learned on the way

- Chrome keeps in-memory Blobs in a limited store. A benchmark that created
  a fresh 256 MiB Blob per click failed after about 2 GiB with
  `NotReadableError`, until garbage collection freed the old ones. Our code
  reported "Error (read-failed)", not a wrong hash. Files picked from disk
  are not held in that store; the benchmark now reuses one Blob.
- A file that changes size while it is read (shorter or longer chunk than
  requested) is reported as "read-failed" instead of hashing a mix of old
  and new content.
