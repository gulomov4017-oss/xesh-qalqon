# ADR 0008: The deploy takes the database from a release pinned by SHA-256

- Status: accepted (phase 3, 2026-12-14)

## Context

The EMBER2024 database ([ADR 0007](0007-ember2024-public-source.md)) is
11.19 MB and never changes. It is built from 4.25 GB of downloads that CI
does not have. Committing it would grow the git history by about 11 MB for
every rebuild. A GitHub release keeps it out of the history, but a release
asset can be deleted and uploaded again under the same name. Its URL alone
therefore says nothing about its content.

## Decision

- The database files are the assets of the release `db-ember2024`:
  `signatures.bin`, `LICENSE-EMBER2024.txt`, `NOTICE.txt`, `manifest.json`.
  The maintainer uploads them by hand; `RELEASE_NOTES.md` is the release
  description.
- `deploy/db-release.json` (committed) pins the release URL and the exact
  size and SHA-256 of each file. `make ember-release` writes it from the
  local build after the publishing gate has passed.
- The deploy (`.github/workflows/deploy.yml`, `make release-db`) downloads
  `https://github.com/gulomov4017-oss/xesh-qalqon/releases/download/db-ember2024/<file>`
  for every pinned file. A missing file, a different size or a different
  SHA-256 stops the run, and nothing is written. Then the gate runs again
  (Python reader, C++ loader, real data, EICAR entry present). After the
  site build, the files in `web/dist/db` are compared with the pin once more.
- Changing the database therefore takes a reviewed commit that changes the
  pin. Replacing a release asset alone only makes the deploy fail.
- The deploy was started by hand until phase 7. Since then it runs after
  every green CI run on `main` (and can still be started by hand); see
  `docs/architecture.md`.

## Consequences

- The repository stays small; the database is downloaded once per deploy
  (11 MB, a few seconds).
- A database that is swapped, truncated or corrupted on the release cannot
  reach the site.
- The daily MalwareBazaar database (`db-latest`, [ADR 0006](0006-db-publishing.md))
  changes every day, so it cannot use a pin written by hand. If it becomes
  the site's database, the daily workflow must also commit the new pin, or
  the deploy must build the database itself. That is decided when abuse.ch
  consents.
