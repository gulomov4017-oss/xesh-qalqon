# Threat model

What XeshQalqon protects, against whom, how, and what it deliberately does
not do. Architecture: [architecture.md](architecture.md).

## What the site promises

1. **Your files stay on your device.** Hashing and lookup run in this
   browser. No file, name, size or hash is sent anywhere.
2. **The answer is honest.** *Known malicious* means the SHA-256 is in
   the database. *Not in known-malware list* means only that: never "safe".
3. **Opening the site is safe.** Nothing a file or a database contains can
   run as code on the page.

## Assets

| Asset | Why it matters |
|---|---|
| The user's files, and their names and hashes | Private. A hash can identify a document; a name can reveal what is in it. |
| The integrity of the result | A wrong "Not in known-malware list" gives false comfort; a wrong "Known malicious" causes alarm. |
| The site's code and database as served | Whoever controls them controls what every visitor runs. |
| The `ABUSE_CH_AUTH_KEY` secret | Belongs to the maintainer's abuse.ch account. |

## Actors

- **A visitor**, who trusts the site with local files.
- **A file author** who wants to attack the visitor: file names and file
  contents are fully under their control.
- **A database author.** Upstream feeds (MalwareBazaar accepts public
  submissions), or anyone who hands the visitor a database file to load.
- **A network attacker** between the visitor and GitHub Pages.
- **A supply-chain attacker** in a dependency, a GitHub Action or the
  toolchain.

## Trust boundaries

1. **File → worker.** The contents are only hashed, never parsed or run.
   Names and sizes cross to the page.
2. **Network → worker / service worker.** `manifest.json` and
   `signatures.bin`.
3. **Worker ↔ page ↔ service worker** messages.
4. **Repository → build → Pages**: code, dependencies, workflows, the
   pinned database release.

## Threats and mitigations

### Privacy

| Threat | Mitigation | Left over |
|---|---|---|
| Files or hashes leave the device | No upload code exists. The CSP's `connect-src 'self'` lets the page and worker talk only to this site, and the only requests are for the site's own files and its database. | — |
| Third-party scripts, fonts or analytics see visits | None are used. The CSP allows only `'self'`, so they could not load. | GitHub Pages, the host, sees which site files are requested, from which IP, like any web host. It sees no file, name or hash. |
| A hash leaks to MalwareBazaar or VirusTotal | Their search links open only when clicked, in a new tab, without a referrer (`rel="noopener noreferrer"`, `referrerpolicy="no-referrer"`, plus a page-wide `no-referrer`). | Clicking sends that one hash to that service, by the user's choice. |
| Data stays on the device | Kept: the language and theme (`localStorage`), and the offline copy of the site and the database (Cache Storage). Results and files are never stored. The About page says so. | Browser storage is visible to anyone who uses the same browser profile. |

### Code injection (the site attacking its visitor)

| Threat | Mitigation | Left over |
|---|---|---|
| A file named `<img src=x onerror=…>`, or HTML in a database's family or source name | Untrusted text reaches the DOM only through `el()` with `textContent`. Lint forbids `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`. E2E tests load hostile names on three pages. | — |
| A code path that still writes a string into an HTML or script sink | Trusted Types (ADR 0012): the browser throws `TypeError`. The only policy accepts only this site's http(s) script URLs, and no second policy can be created. | Browsers without Trusted Types rely on the layers above. |
| Inline or injected scripts, `eval` | CSP `script-src 'self' 'wasm-unsafe-eval'`. No `'unsafe-inline'`, no `'unsafe-eval'`. Pinned by a unit test. | — |
| A malformed database file crashes or misleads the engine | The C++ loader checks, in order: the header; that the sizes add up before allocating; the SHA-256 seal; sorted unique digests; bounds; names without control or bidi characters. It is tested with truncated and garbage files and by mutation testing, under ASan/UBSan natively. WebAssembly memory is also isolated from the page. | — |
| Spreadsheet formula injection in the CSV report | Cells that start with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`. | — |

### Integrity of what is served

| Threat | Mitigation | Left over |
|---|---|---|
| A network attacker changes files in transit | GitHub Pages serves HTTPS only. | A compromised certificate authority (out of scope). |
| The database release is replaced on GitHub | The deploy downloads each file and stops unless size and SHA-256 match `deploy/db-release.json`. Changing that file takes a commit to `main`, which runs CI. The C++ gate then loads the database again. | Someone with write access to the repository (see below). |
| A broken database is published | Two gates: the Python reader and the C++ loader under sanitizers. They also require real data, the EICAR self-test entry, and (for daily builds) "not below half the previous size". A failed build changes nothing. | — |
| The offline copy serves a mismatched or broken database | The service worker stores the database only after a full SHA-256 check. It keys the file by that hash and swaps the manifest last; a failure keeps the old pair (ADR 0011). | — |
| An old version keeps running after a fix | Every build has a new service worker version. Pages show "A new version is ready" within one visit, and `sw.js` is checked past the HTTP cache. | The user decides when to switch. |
| What is live differs from what was built | After each deploy, `check_site.py` compares every live file, byte for byte, with the deployed artifact. | — |

### Supply chain and repository

| Threat | Mitigation | Left over |
|---|---|---|
| A compromised npm package | No dependency runs in the visitor's browser: the shipped code is ours plus Emscripten's generated glue, which is checked for eval-like code. npm packages are build-time tools only, pinned exactly, installed with `npm ci` from the committed lockfile, and updated by Dependabot pull requests that must pass CI. | A compromised build tool could change the build output. |
| A moved tag in a GitHub Action | Every action is pinned to a full commit SHA. A test fails CI otherwise. | — |
| Workflows with too much power | Default token permission is `contents: read`. Write permissions exist only in the jobs that publish. There is no `pull_request_target`, and checkouts do not keep the token. Deploys run only after green CI on a push to `main` of this repository. | — |
| A secret committed by mistake | A secret scanner checks the tree and the whole git history on every CI run. `.env` and key files are ignored and forbidden. The abuse.ch key is read only from an environment variable and never printed (tested). | — |
| The EICAR test string makes antivirus block the site | It is never in the repository or the bundle (the scanner forbids it). Only its SHA-256 is stored; the Lab page links to eicar.org. | — |

### Availability and resource use

| Threat | Mitigation | Left over |
|---|---|---|
| A huge file freezes the page | Hashing runs in a worker, in 4 MiB chunks, with progress and cancel. Memory stays flat; more than 4 GiB is tested. | Slow disks are slow. |
| A huge database file | The manifest is limited to 16 KiB and the database to 256 MiB. Sizes are enforced while reading, before anything is allocated. | — |
| HashDoS: many entries crafted to share one bucket | Buckets come from SHA-256, which nobody can steer cheaply in a useful way. Entries come from our own build, not from visitors. A planted partial collision would only lengthen one chain, slowing lookups of those entries. | Not keyed (no SipHash): accepted, see the Lab page and LEARNING section 5.7. |

## Out of scope, by design

- **Unknown or modified malware.** Hash matching finds only exact copies
  of known files. One changed byte gives a different hash. This is the
  first limitation on the About page; the site is not an antivirus.
- **A compromised device or browser.** Malware already running on the
  device, or a malicious extension, can see everything the page sees.
- **Someone with write access to the repository**, or the maintainer's
  GitHub account. They can change code, the pin and the workflows. Branch
  protection and two-factor authentication are the controls here, outside
  the code.
- **Clickjacking.** `frame-ancestors` does not work in a `<meta>` CSP, and
  GitHub Pages cannot send headers, so another site could frame this one.
  The page has no actions worth tricking someone into: it has no account
  and no server, and files never leave the device.
- **Correctness of the upstream data.** A hash listed by mistake upstream
  shows up as *Known malicious*. The source and date of the database are
  always shown.
