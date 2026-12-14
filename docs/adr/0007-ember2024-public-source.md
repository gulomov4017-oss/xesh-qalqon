# ADR 0007: EMBER2024 is the public database until abuse.ch consents

- Status: accepted (phase 3, 2026-12-14)

## Context

The public site may not publish a MalwareBazaar-derived database without
abuse.ch's consent ([ADR 0006](0006-db-publishing.md)). Of the freely
licensed sources checked ([db-pipeline.md](../db-pipeline.md)), only
EMBER2024 has malicious *file* SHA-256 hashes under a licence that allows
redistribution: Apache License 2.0. It is a fixed snapshot (files first seen
on VirusTotal from 2023-09-24 to 2024-12-14) and is 24 GB in full.

## Decision

- The public site uses a database built from EMBER2024: records labelled
  malicious from the **test split** (the newest 12 weeks) and the
  **challenge set**, plus the EICAR test entry for the self-test. This
  needs 4.25 GB of downloads instead of 24.3 GB, fits the 15 MB budget
  without a time window, and has a clear date range.
- The site states that this is a **static snapshot, up to December 2024**
  (`snapshot_until` in the manifest) and shows the attribution.
- Apache-2.0 duties are met by publishing the licence text and a NOTICE
  (attribution, citation, changes made, input files with SHA-256) next to
  the database.
- Once abuse.ch consents and `XQ_PUBLISH_REAL_DB` is set, the daily
  MalwareBazaar database replaces it as the default.

## Consequences

- Visitors get real malware hashes now, honestly labelled as old: any
  malware first seen after 2024-12-14 is not in the list.
- The build is reproducible: NOTICE lists the exact input files.
- The dataset is static, so the database is built once, not daily.
