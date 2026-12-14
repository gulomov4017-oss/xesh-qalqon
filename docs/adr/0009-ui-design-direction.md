# ADR 0009: Interface design "Asbob" (instrument panel)

- Status: accepted (phase 4, 2026-12-15)

## Context

Before building the interface, two design directions were mocked up with
the site's own constraints (system fonts, strict CSP, dark theme by
default, one accent colour, status colours that never mean "safe"):

- **A, "Asbob"** (instrument panel): dense and precise, with a sidebar and a
  results table. Suits a long list of files.
- **B, "Qalqon"** (calm guide): large type, cards, and plain-language text
  for people who are not technical.

## Decision

The maintainer chose **A**, with two additions taken from B:

1. A row with the status "Known malicious" opens, by mouse or keyboard
   (the status badge is a button with `aria-expanded`), into a
   plain-language explanation. It says what was found, which family, when
   it was first seen, and what to do: "Do not open it, and delete it".
2. When nothing has been scanned yet, the drop zone carries one line:
   "Fayllaringiz kompyuteringizdan chiqmaydi — tekshiruv shu brauzerda
   boʻladi." (Your files never leave your computer — the check runs in this
   browser.)

**The three results, exactly:**

| Internal | Uzbek (default) | English |
|---|---|---|
| `known-malicious` | Maʼlum zararli | Known malicious |
| `not-in-list` | Zararlilar roʻyxatida yoʻq | Not in known-malware list |
| `error` | Tekshirib boʻlmadi | Could not check |

"Could not check" replaces "Error". It says what happened to the file, and
it is no verdict about it. The reason is shown next to it (could not be
read, cancelled, no database).

**Spelling:** the Uzbek text uses the official characters: ʻ (U+02BB) in
oʻ and gʻ, and ʼ (U+02BC) for the tutuq belgisi. A unit test rejects
ASCII apostrophes and look-alike quotation marks in the Uzbek catalogue.

**Look:**

- Colours:
  - dark: background `#0b0f14`, accent `#58a6ff`;
  - light: background `#f4f6f9`, accent `#0a62c2`;
  - status colours: red for "known malicious", grey for "not in list",
    amber for "could not check".
- Every status has its own icon shape (octagon, circle, triangle), so it
  does not rely on colour alone.
- Every text and background pair is at least 5.4:1, above the WCAG AA
  minimum of 4.5:1.
- System font stacks only: nothing is downloaded, nothing reaches a font
  server.

**Structure:**

- One page, with hash routes (`#/`, `#/lookup`). The engine and the
  database stay loaded when switching between Scanner and Hash lookup, and
  the scan results stay. GitHub Pages needs no rewrite rules for this.
- The theme (`dark`/`light`) and the language (`uz`/`en`) are remembered in
  `localStorage`, on this device only (no cookies). `prefs-init.js` applies
  them before the first paint, so the page does not flash.
- Only pages that exist are in the navigation. Phase 5 adds Database, How it
  works, Lab and About.
- The phase 2 developer page moves to `harness.html`. It stays for the
  engine tests and benchmarks and is not linked from the site.

## Consequences

- A long scan (thousands of files) stays readable. The table shows 200 rows
  at a time with a "show more" button; filters and counts cover all rows.
- Text that does not change with each scan (explanations, the limitations
  note) is in the i18n catalogue, so English needs no other code. A
  TypeScript type makes a missing English string a build error.
- The two mock-ups shown before this decision were throw-away HTML files
  and are not kept in the repository. The design is now the code itself:
  `web/src/styles/app.css` (colours, layout) and `web/src/ui/` (structure).
- The results table needs about 940 px. Below that width of the content area
  (a CSS container query, not the window width, because the sidebar takes
  236 px) each result becomes a stacked block with labels.
