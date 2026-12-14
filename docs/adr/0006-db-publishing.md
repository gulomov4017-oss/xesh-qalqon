# ADR 0006: The database is built daily, gated twice, and published only with consent

- Status: accepted (phase 3)

## Context

The scanner is only as useful as its database, and MalwareBazaar is the best
open source of known-malicious file hashes. Its Terms of Use (read
2026-12-14, see [db-pipeline.md](../db-pipeline.md)) allow free non-profit
use but forbid derivative works "without the express consent of abuse.ch
and/or Spamhaus". A database file published on a public site is a derivative
work. The maintainer is asking for consent
([permission-request.md](../permission-request.md)); the answer is pending.

A database is also untrusted input to the site and the single thing that
decides "Known malicious". A truncated export, a format change upstream or a
bug in the builder must never reach visitors.

## Decision

1. **Build everything, publish nothing by default.** `update-db.yml` builds
   and checks a real database every day once the `ABUSE_CH_AUTH_KEY` secret
   exists, so the pipeline is proven before consent arrives. The upload and
   the release happen only when the repository variable
   `XQ_PUBLISH_REAL_DB` is `true`. The maintainer sets it after written
   consent and records it here.
2. **The public site ships the sample database** until then, plus "load your
   own database": anyone can build one locally with their own key; it never
   leaves their computer.
3. **Two independent checks before publishing.** The Python reader and the
   C++ loader (sanitizer build; the same code the browser runs) must both
   accept the file and agree with `manifest.json`. Also: not empty, not
   sample data, at least 50 % of the previous entry count.
4. **Failure changes nothing.** The release assets are only replaced after
   the gate; a failed run leaves the previous database. The database is
   uploaded before the manifest, and the deploy (phase 7) re-runs the gate
   on the pair it downloads.
5. **Least privilege.** The job that downloads and parses external data has
   a read-only token; only the publish job can write, and it only moves an
   already-checked artifact.
6. **15 MB budget, newest first.** When the data is larger, the newest N
   days that fit are kept (about 416 000 entries). Older malware is still
   malware, so the window is reported in the manifest and on the site.

## Consequences

- Visitors get a working site and an honest "SAMPLE" label before any real
  data can be published.
- Turning on real data is one variable, no code change.
- If abuse.ch says no, the pipeline still serves users who build locally,
  and EMBER2024 (Apache-2.0, static 2023–2024) remains a possible public
  source.
- A daily build that fails shows up as a failed workflow run; visitors keep
  yesterday's database.
