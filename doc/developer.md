# Developer Guide

Practical "how do I set up, build, run, test and publish this" documentation for
the Markdown & Marp Reader Chrome extension.

## 1. Prerequisites

- **Node.js 20 or newer** (CI pins Node 22) — <https://nodejs.org/>. With
  [nvm](https://github.com/nvm-sh/nvm): `nvm install 22 && nvm use 22`.
- **npm** — the lockfile was produced with npm 11. Very old npm versions
  (notably npm 10.9.x) can crash on this dependency tree with an `edgesOut`
  arborist error; upgrade with `npm install -g npm@latest` if that happens.
- **Git** — <https://git-scm.com/downloads>.
- **Chrome 116+** (or another Chromium-based browser) for manual testing.
- For the end-to-end test: **Chrome for Testing** (downloaded by
  `npm run e2e:chrome`) or a Chrome/Chromium binary via `CHROME_PATH`.

There is no compiler, native module or platform SDK to install: the whole
build is Node + esbuild. A code editor with ESLint and Prettier support is
recommended but optional.

## 2. Set up the development environment

### 2.1 Clone and install

```sh
git clone https://github.com/kgfly/markdown-marp-reader.git
cd markdown-marp-reader
node --version   # must be v20 or newer; v22 recommended
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`. Use
`npm install` only when you deliberately add or upgrade a dependency (and
commit the updated lockfile).

### 2.2 Build and load the extension

```sh
npm run build
```

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this repository's `dist/` folder.
4. Pin the extension to the toolbar via the puzzle-piece icon.

Each toolbar-icon click opens a new `viewer.html` tab; multiple independent
reader tabs can stay open at once. The viewer's **New tab** button opens an
additional `viewer.html` tab. `dist/` is gitignored build output — never edit it
by hand.

### 2.3 Verify the setup

```sh
npm test              # unit / integration tests
npm run lint          # ESLint
npm run format:check  # Prettier
npm run validate      # structural checks on dist/
```

`npm run validate` expects a fresh build, so run `npm run build` first. Or run
everything at once with `npm run check` (lint, format check, coverage tests,
build, validate).

Optional end-to-end run against a real Chrome:

```sh
npm run e2e:chrome    # one-time: download Chrome for Testing into .chrome/
npm run e2e           # build, then drive the unpacked extension
```

### 2.4 Editor setup

- **Prettier** is the formatter of record (`.prettierrc.json`, 90-column
  lines, single quotes, trailing commas). Enable format-on-save.
- **ESLint** uses the flat config in `eslint.config.js`; install the editor's
  ESLint integration so problems show inline.
- The project is plain modern JavaScript (ES modules, no TypeScript) on Node 20+.
- Keep line endings LF (`git config core.autocrlf false` on Windows).

In VS Code, the **ESLint** and **Prettier — Code formatter** extensions pick up
the repo configuration with no further setup.

## 3. Repository layout

```
src/
  background/background.js   MV3 service worker: opens the viewer tab
  core/                      pure ES modules, no DOM globals needed for most logic
    frontmatter.js           small YAML front-matter parser
    detect.js                title/Marp detection
    paths.js                 POSIX-normalized path + resource resolution helpers
    file-bundle.js           in-memory file set, markdown picking, blob URLs
    resources.js             rewrites relative src/href/CSS url() to blob: URLs
    markdown.js              marked + KaTeX + DOMPurify rendering
    marp.js                  Marp Core rendering, slide document + navigation
    mermaid.js               Mermaid fence rendering after sanitization
    export.js                pure export helpers: file names, CSS url() inlining,
                             standalone HTML builders, page-break maths
    export-assets.js         embeds images/fonts/CSS as data URLs, prepares
                             standalone document and deck exports
    export-render.js         browser-only adapters: html2canvas, jsPDF, PptxGenJS
  ui/drop.js                 drag-and-drop / directory-entry walking
  ui/file-tree.js            folder-tree building and file-type labels
  ui/slide-state.js          slide index stepping
  ui/toc.js                  heading-outline collection and active-heading picking
  viewer/main.js             viewer controller (DOM, keyboard, modes, theme)
  extension/                 static files copied verbatim into dist/
    manifest.json            Manifest V3, file:// host access for deep links
    viewer.html, viewer.css  full-page viewer UI
scripts/
  build.mjs                  esbuild bundles + vendor/icon copying, --watch
  validate.mjs               structural/CSP/size checks for the built extension
  package.mjs                deterministic zip in release/
  make-icons.mjs             regenerates assets/icons/*.png from code
  e2e.mjs                    Puppeteer smoke test against the unpacked dist/
  lib/{files,zip}.mjs        file listing and ZIP writer/reader used by scripts
test/                        Vitest + jsdom unit/integration tests
dist/                        build output (gitignored) — load this in Chrome
release/                     packaged zip (gitignored)
```

`src/core` is intentionally DOM-light so it can be unit tested quickly; the
viewer wires it to the page.

### 3.1 How export works

The **Export** menu is driven by `runExport()` in `src/viewer/main.js`; the
chosen format alone selects the pipeline:

| Format              | Pipeline                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Document HTML / PDF | `prepareDocumentExport` → `buildDocumentHtml` → (`.html`) or `documentHtmlToPdfBlob`           |
| Slides HTML         | `prepareDeckExport` → `buildDeckHtml`                                                          |
| Slides PDF / PPTX   | `prepareDeckExport` → `renderDeckSlideImages` → `deckImagesToPdfBlob` / `deckImagesToPptxBlob` |

Two implementation details are worth knowing before you touch them:

- **Two Marp engines.** The preview renders Marp with `inlineSVG: true` (an
  `<svg><foreignObject>` per slide), which is what gives exact Marp layout in
  the iframe. html2canvas cannot rasterise `foreignObject`, so exports ask
  `renderMarp(text, { inlineSVG: false })` for plain `.marpit > section` markup
  instead. `src/core/marp.js` caches one engine per flag; the deck size is read
  out of Marp's own CSS by `extractDeckSize`.
- **Off-screen iframes are hostile.** `export-render.js` hosts each page/slide
  in a hidden iframe (`opacity: 0`, `pointer-events: none` — never
  `visibility: hidden`). The `load` event can fire before `srcdoc` exists, so
  readiness is polled; `requestAnimationFrame` is throttled for off-screen
  frames, so `nextFrames` always has a `setTimeout` fallback; `document.fonts.ready`
  is bounded by a timeout; and content height comes from `body.scrollHeight`,
  because `documentElement.scrollHeight` is floored at the viewport.

`src/core/export-render.js` is excluded from coverage because jsdom has no
canvas or layout engine — those paths are covered by the export assertions in
`npm run e2e`. The three export libraries (html2canvas, jsPDF, PptxGenJS) are
the reason `viewer.js` is ~3.15 MiB; keep an eye on `npm run validate`, which
enforces the size budget.

## 4. Everyday development

### Build and watch

```sh
npm run dev       # rebuild on change — keep this running while you work
npm run build     # one-off production build -> dist/
```

`npm run dev` rebuilds the bundles on every change and copies edits to
`manifest.json`, `viewer.html` and `viewer.css` into `dist/`.

`npm run build` prints the file count and size. The build:

1. bundles `src/viewer/main.js` → `dist/viewer.js` (IIFE, target Chrome 116);
2. bundles `src/background/background.js` → `dist/background.js`;
3. copies `manifest.json`, `viewer.html`, `viewer.css`, icons and
   `THIRD_PARTY_NOTICES.md`;
4. copies `katex.min.css` and the KaTeX fonts to `dist/vendor/katex/`.

Two esbuild plugins keep the bundle from ballooning:

- `stub-mathjax` replaces `mathjax-full/*` with an inert stub. Marp Core
  imports MathJax at module scope even when `math.lib` is `'katex'`; the stub
  removes ~1.7 MB of unused code.
- `single-katex` resolves the bare `katex` import to the ESM build so the
  viewer and Marp's CommonJS `require('katex')` share one copy instead of
  bundling KaTeX twice.

If you change math handling, check `viewer.js` size and re-run
`npm run validate` — the bundle should stay around 2 MB, not 4 MB.

### Reload after changes

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → select `dist/`.
3. After each rebuild, press the reload button on the extension card and
   refresh any open viewer tab.

The toolbar action opens a new `viewer.html` tab on every click. The in-page
**New tab** button also opens another tab for an independent file/folder.

### Before opening a pull request

```sh
npm run format        # rewrite files with Prettier
npm run check         # lint + format:check + test:coverage + build + validate
```

While iterating, run only the relevant test file, then the full check once:

```sh
npx vitest run test/markdown.test.js
```

## 5. Tests

### Unit / integration (Vitest + jsdom)

```sh
npm test              # run once
npm run test:watch    # watch mode
npm run test:coverage # text + JSON coverage; enforces thresholds
```

Coverage thresholds live in `vitest.config.js` (80% lines/functions/statements,
70% branches, V8 provider) and apply to `src/**` excluding the thin viewer
controller, the page shell, the service worker and build scripts. The report is
written to `coverage/` (`coverage-summary.json` is what CI reads).

The suite covers front matter, detection, path/resource resolution, Markdown +
KaTeX + sanitization, Marp rendering, slide stepping, the file bundle, the file
browser tree, drop walking, the folder picker, and static assertions about
`manifest.json` / `viewer.html` (for example, that every element id `main.js`
looks up exists in the HTML).

### End-to-end (real Chrome + Puppeteer)

```sh
npm run e2e:chrome            # download Chrome for Testing into .chrome/
npm run e2e                   # build, then drive the unpacked extension
npm run e2e -- --skip-build   # reuse the current dist/
```

The test loads `dist/` with `--load-extension`, opens a Markdown document and a
Marp deck through the real file input, and asserts:

- inline and display math become KaTeX nodes, the data-URI image survives, and
  a GFM table renders;
- the Marp deck shows two `svg[data-marpit-svg]` slides, KaTeX inside the
  iframe, `→` advances to `2 / 2` with exactly one active slide, `Home`
  returns to `1 / 2`;
- dropping a two-file folder renders its `README.md` and resolves
  `pixel.png` to a `blob:` URL with no missing-resource notice;
- the **Export** menu shows document options for Markdown and slide options for
  a deck, and each of the five downloads arrives with the right name and
  contents: standalone HTML with inlined assets and KaTeX fonts, a `%PDF-`
  header for both PDFs, navigable slide HTML, and a `.pptx` containing every
  slide;
- there are no page errors or console errors.

Chrome selection order is `CHROME_PATH`, then the bundled `.chrome/` download,
then common install paths. **Branded Google Chrome 137+ refuses
`--load-extension`**, which is why the script downloads Chrome for Testing;
if you see a 15-second service-worker timeout, point `CHROME_PATH` at a
Chrome for Testing binary.

The e2e test is not run on Windows CI; Linux and macOS work locally.

### Lint, format, validate

```sh
npm run lint          # ESLint flat config
npm run format:check  # Prettier
npm run format        # rewrite files
npm run validate      # checks dist/: MV3 manifest, version match, icons,
                      # required files, CSP, no remote/inline scripts, size
npm run check         # lint + format:check + test:coverage + build + validate
```

`npm run validate` must run after `npm run build`; it fails if `dist/` is stale
or missing. `THIRD_PARTY_NOTICES.md` is shipped inside the extension, so update
it whenever a dependency with a new license is added.

## 6. Packaging

```sh
npm run package                 # build + pack
npm run package -- --skip-build # pack the current dist/
```

Output: `release/markdown-marp-reader-<version>.zip`. The ZIP writer is
deterministic (sorted entries, fixed timestamps, deflate), so rebuilding the
same sources produces a byte-identical archive — useful for verifying a store
upload.

The zip is an **unpacked-extension** archive: to install manually, extract it
and use **Load unpacked**. To publish, upload the zip itself.

> **`release/` itself is not loadable** — it contains only the zip, so Chrome
> reports "Manifest file is missing or unreadable". Load `dist/` after a build,
> or extract the zip into a separate folder and load that folder.

```sh
npm run build   # then load dist/
# or, to install the packaged zip:
unzip release/markdown-marp-reader-1.0.0.zip -d ~/markdown-marp-reader
# then load ~/markdown-marp-reader
```

## 7. Publishing

### Version bump

`package.json` and `src/extension/manifest.json` must carry the same version;
`npm run validate` enforces this. Release automation derives the version from
the release tag and writes it into both files during the build
(`scripts/set-version.mjs`), so a manual **Release** dispatch does not require
a matching checked-in version. To keep local builds and nightlies aligned with
the next release, update both files anyway, regenerate the lockfile if npm
asks, then:

```sh
npm run check
npm run package -- --skip-build
```

### GitHub Release

`.github/workflows/release.yml` runs when a `vX.Y.Z` tag is pushed (or manually
via `workflow_dispatch`). The tag is the source of truth for the version: the
workflow writes it into `package.json` and the manifest for the build, then
calls the shared `package.yml` workflow (full `npm run check` + zip) and
publishes the zip together with `SHA256SUMS.txt` as a GitHub Release. Release
assets also get GitHub build-provenance attestations.

A manual **Release** run creates the tag when it does not exist yet: leave the
tag input empty to tag the selected default-branch commit as
`v<package.json version>`, or enter any `vX.Y.Z` tag to release that version.
The tag is pushed after `npm run check` and packaging succeed, so a failed
build never leaves a release tag behind. Existing tags are never moved; enter
an existing tag explicitly to re-release it. The usual path is still to push a
tag:

```sh
git tag v1.0.0
git push origin v1.0.0
```

Verify a downloaded asset with:

```sh
gh attestation verify markdown-marp-reader-1.0.0.zip \
  -R kgfly/markdown-marp-reader
```

### Nightly builds

`.github/workflows/nightly.yml` runs daily at 09:00 UTC (and manually). It
builds **only if `main` moved** since the last nightly, then publishes
`nightly-YYYYMMDD` as a pre-release with a dated asset
(`markdown-marp-reader-nightly-YYYYMMDD.zip`) and `SHA256SUMS.txt`. The 3 most
recent nightlies are kept; older releases and tags are deleted automatically.

```sh
gh workflow run nightly.yml                  # normal run (skips if main is unchanged)
gh workflow run nightly.yml -f force=true   # build regardless
```

Nightlies keep the manifest version from `package.json`; only the filename is
dated. Install them the same way as a release: extract, then **Load unpacked**.

### Chrome Web Store

Live listing:
<https://chromewebstore.google.com/detail/markdown-marp-reader/noegojfalclfdoieleekopcbeogmkafg>
(extension ID `noegojfalclfdoieleekopcbeogmkafg`, used in the store URL only —
nothing in the code depends on it).

The steps below create the item from scratch; for a new version, bump the
version (see above), run `npm run package`, and jump to step 6.

1. Register as a developer in the
   [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   (one-time fee).
2. Create a new item and upload `release/markdown-marp-reader-<version>.zip`.
3. Store listing: name, short description, detailed description, screenshots
   (1280×800 or 640×400), 128×128 icon (already in the package).
4. Privacy practices: this extension collects no user data. The only requested
   permission is the `file:///*` host permission, used to read a document named
   by a `?file=` deep link (and gated by the user's **Allow access to file
   URLs** setting). Declare both clearly; the common rejection is an
   unexplained permission.
5. Visibility: **Unlisted** is a good default for a personal tool; **Public**
   requires review (usually hours to a few days).
6. After approval, every later version is uploaded and submitted by
   `release.yml`; the dashboard's **Upload new package** button is only a
   fallback.

Store credentials are never in this repository. They live in GitHub Actions
secrets, and the release workflow submits the zip to the store automatically —
the setup for that is the next section.

#### Automated store releases

`release.yml` runs on a `v*.*.*` tag (or a manual dispatch) and, after the
GitHub Release is created, runs `scripts/publish-store.mjs` (taken from the
default branch, so automation fixes apply when re-releasing an older tag)
against the Chrome Web Store API v2:
`POST /upload/v2/publishers/<publisher>/items/<item>:upload`, then
`POST /v2/publishers/<publisher>/items/<item>:publish`. Nightlies run in
`nightly.yml` and never touch the store. Nothing is uploaded when the CWS
secrets are absent — the job prints a notice and the release continues.

Configure either of these two credential shapes as **repository secrets**:

| Secret                     | Notes                                                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `CWS_SERVICE_ACCOUNT_JSON` | **Preferred.** Full service-account key JSON, or a path to it. No refresh token, so nothing silently expires after 7 days.         |
| `CWS_PUBLISHER_ID`         | Publisher ID from the Developer Dashboard → **Publisher → Settings**. Required either way; also accepted as a repository variable. |
| `CWS_CLIENT_ID`            | Alternative to the service account: OAuth client ID.                                                                               |
| `CWS_CLIENT_SECRET`        | OAuth client secret.                                                                                                               |
| `CWS_REFRESH_TOKEN`        | Refresh token for the `https://www.googleapis.com/auth/chromewebstore` scope.                                                      |
| `CWS_ITEM_ID`              | Optional repository **variable**; defaults to this extension's store ID.                                                           |

Service account (recommended for CI):

1. In Google Cloud Console, create/select a project and enable the
   **Chrome Web Store API**.
2. Create a service account (no IAM roles needed) and a JSON key for it.
3. In the Developer Dashboard, under **Account**, add the service account's
   e-mail address. Only one service account can be attached to a publisher.
4. Store the key JSON as `CWS_SERVICE_ACCOUNT_JSON` and the publisher ID as
   `CWS_PUBLISHER_ID`. No OAuth consent screen is involved on this path, and
   nothing expires on a timer.

OAuth refresh token (fine for a personal account):

1. Enable the Chrome Web Store API in the same Google Cloud project.
2. OAuth consent screen → External; add the publishing Google account as a test
   user. Publish the app before relying on this in CI: refresh tokens issued
   while the consent screen is in **Testing** expire after 7 days.
3. OAuth client ID → **Web application**, redirect URI
   `https://developers.google.com/oauthplayground`.
4. In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground),
   use your own credentials, authorize
   `https://www.googleapis.com/auth/chromewebstore`, then exchange it for a
   refresh token.
5. Store client ID, client secret and refresh token as the three secrets above.

#### Without API credentials (manual publish)

There is no way around a Google Cloud project for programmatic publishing: API
credentials can only come from one, and the Chrome Web Store API itself is free
(no billing account or charge is involved in calling it). Until a project and
the secrets exist, publishing stays manual, and **that is fine** — the release
pipeline behaves exactly as before:

1. Open the GitHub Release and download `markdown-marp-reader-<version>.zip`.
2. Developer Dashboard → your item → **Upload new package** → pick the zip →
   **Submit for review**.

The `store` job prints that checklist into the run summary so it is not
forgotten. Adding the secrets later requires no code or workflow change: the
next release starts publishing automatically.

Behaviour worth knowing:

- **Idempotent.** Before uploading, the script calls `:fetchStatus`. If
  `package.json`'s version is already published or already awaiting review, it
  exits 0 without touching the store, so re-running a release is safe.
- **Version bump is mandatory.** The store rejects an upload whose manifest
  version it already has; `crxVersion` in the API response is compared with
  `package.json` and a mismatch fails the job.
- **Review is asynchronous.** `:publish` returns `SUBMITTED_FOR_REVIEW`; Google
  then spends hours to days reviewing. The GitHub Release therefore exists
  before the store listing shows the new version.
- **Visibility is whatever the dashboard has.** Switching _Unlisted_ ↔ _Public_
  in the dashboard requires publishing manually once before the API accepts
  publishes again.
- **Policy problems fail loudly.** A taken-down item aborts the job; warnings in
  the publish response are mirrored as `::warning::` annotations and in the job
  summary.
- The job uses `permissions: contents: read` and checks out the released tag, so
  the version it uploads matches the release. Add a `chrome-web-store`
  [environment](https://docs.github.com/actions/deployment/environments) with
  required reviewers if you want a human in the loop before Google gets the zip.
- A publish rejected because a submission is already in review is downgraded to
  a warning, so a re-run does not turn the release red.

Local helpers:

```sh
npm run store:status    # print the item state (published / submitted version)
npm run store:publish -- --dry-run   # check everything, stop before the upload
npm run store:publish                # upload + submit what package.json says
```

## 8. CI / PR gate

`.github/workflows/pr.yml` runs on every pull request targeting `main` and on
pushes to `main`, with `permissions: contents: read` and per-ref concurrency
that cancels superseded runs.

Matrix: `ubuntu-latest`, `macos-latest`, `windows-latest`, `fail-fast: false`.
On each OS: `npm ci` → `npm run build` → `npm run lint` → `npm run validate` →
`npm run test:coverage`. Linux additionally runs the Prettier check, the
coverage floor, the Chrome e2e test, packaging, and uploads the coverage report
and extension zip as artifacts.

The coverage floor is enforced on Linux only (the unit suite is identical
everywhere): `MIN_COVERAGE=80` is compared against
`coverage/coverage-summary.json` and written to the job summary.

### Build workflows

| Workflow      | Trigger                                 | What it does                                                             |
| ------------- | --------------------------------------- | ------------------------------------------------------------------------ |
| `pr.yml`      | PRs / pushes to `main`                  | Full gate on 3 OSes; Linux also packages a zip artifact                  |
| `package.yml` | called by `nightly.yml` / `release.yml` | Reusable: `npm run check` → extension zip → artifact                     |
| `nightly.yml` | 09:00 UTC daily, or manual              | Builds only if `main` moved; publishes dated pre-release, keeps newest 3 |
| `release.yml` | tag `v*.*.*`, or manual                 | Full check + zip + checksums + build provenance + GitHub Release         |

`package.yml` is platform-independent (the zip contains no native binaries), so
nightly and release builds each use a single `ubuntu-latest` runner.

### Requiring the gate

Checks are only blocking once branch protection requires them. In the GitHub UI:
**Settings → Branches → Add branch protection rule** for `main` → **Require
status checks to pass** → select `Test (ubuntu-latest)`,
`Test (macos-latest)`, and `Test (windows-latest)`.

Or with `gh` (after the checks have run at least once):

```sh
gh api -X PUT repos/kgfly/markdown-marp-reader/branches/main/protection \
  -F 'required_status_checks[strict]=true' \
  -F 'required_status_checks[contexts][]=Test (ubuntu-latest)' \
  -F 'required_status_checks[contexts][]=Test (macos-latest)' \
  -F 'required_status_checks[contexts][]=Test (windows-latest)' \
  -F 'enforce_admins=true' \
  -F 'required_pull_request_reviews[required_approving_review_count]=0'
```

Tweak the review/admin options to taste; the status-check names must match the
job names exactly.

## 9. Troubleshooting

| Symptom                                         | Cause / fix                                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Service-worker timeout in `npm run e2e`         | Branded Chrome ≥ 137 cannot `--load-extension`. Run `npm run e2e:chrome` or set `CHROME_PATH` to Chrome for Testing.             |
| `npm ci` crashes with `edgesOut`                | Old npm (10.9.x) arborist bug. `npm install -g npm@latest`.                                                                      |
| Images show as broken, notice appears           | You opened a single file instead of its folder. Use **Open folder** so sibling assets are readable.                              |
| `validate` complains the version does not match | Bump both `package.json` and `src/extension/manifest.json`.                                                                      |
| `viewer.js` ~4 MB                               | The `stub-mathjax` / `single-katex` esbuild plugins are not active; check `scripts/build.mjs`.                                   |
| Math renders but fonts look wrong               | `dist/vendor/katex/` is missing; rebuild instead of copying `viewer.js` alone.                                                   |
| Viewer tab shows stale code after a build       | Reload the extension card in `chrome://extensions`, then refresh the viewer tab.                                                 |
| Prettier fails on Windows line endings          | `format:check` runs on Linux CI only; keep files LF locally (`git config core.autocrlf false`).                                  |
| Store upload fails: "version … already exists"  | The store keeps the previous upload. Bump `package.json` + manifest and re-run.                                                  |
| Store job skipped with a notice                 | No `CWS_*` secrets in the repository. See §7 "Automated store releases".                                                         |
| `invalid_grant` refreshing the access token     | The OAuth consent screen is in **Testing**, so the refresh token expired after 7 days. Publish the app or use a service account. |
| Store job fails: "pending review"               | A previous submission is still being reviewed. Wait, or run `:cancelSubmission` in the API playground, then re-run.              |

## 10. Security model

- The manifest requests **no API permissions**. The single host permission is
  `file:///*`, and it is only exercised when the page is opened with an explicit
  `?file=` deep link. Chrome additionally requires the user to enable **Allow
  access to file URLs**; without it the fetch fails and the viewer shows an
  error instead of reading anything. All other files come from user gestures
  (`<input type="file">`, drag-and-drop), not from the filesystem API.
- A deep link reads the document named in the URL plus the files it explicitly
  references (images, styles, linked Markdown). It cannot enumerate a folder, so
  the file browser only lists the opened document.
- Markdown HTML is sanitized with DOMPurify (scripts, iframes, event handlers
  and inline styles' dangerous URLs are stripped).
- Marp output is isolated in `<iframe sandbox="allow-same-origin">` **without**
  `allow-scripts`; its HTML is never passed through the parent DOM.
- The extension CSP is `script-src 'self'; object-src 'self'`, and
  `npm run validate` fails if it is relaxed or if remote scripts/styles appear.
- No telemetry, analytics or remote code. Rendering is fully offline.

## 11. Design note: opening `.md` from the address bar

The most common feature request is "let a `file:///…/notes.md` URL — or a `.md`
file double-clicked in my file manager — open in the reader". It cannot be done
from the extension alone, and this is a platform limit rather than a missing
implementation:

- Chrome extensions cannot register as the default handler for a MIME type or
  the `file:` scheme. Chrome Apps had a `file_handlers` manifest key; Chrome
  Apps are gone, and extensions never had it. Firefox's
  `navigator.registerContentHandler` only covers web schemes.
- A navigation the user starts is not visible to the extension. MV3 has no
  blocking `webRequest`, and `declarativeNetRequest` only sees requests that
  travel through the network stack — a `file:` document is read straight from
  disk, so nothing can redirect it to `viewer.html`.
- `chrome.action.onClicked`, the omnibox and context menus all fire only after
  the user has asked the extension to do something. They are not page-load
  hooks.

A related, implemented escape hatch is the `file` query parameter
(`viewer.html?file=/abs/notes.md`): a launcher or script can open a specific
document, and the viewer reads it with the `file:///*` host permission. It is
not an address-bar hook — typing the URL still bypasses the extension — and it
cannot list a folder. See the README's _Open from the command line_ section.

Options, if automatic address-bar handling is ever wanted, and what each would
cost:

| Approach                                                           | Handles                              | Cost                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chrome.omnibox` keyword (`md <path>`)                             | local paths typed in the address bar | Uses the `file:///*` host permission already present, but still needs _Allow access to file URLs_ and shows the same no-directory-listing limit as the `?file=` deep link. |
| `declarativeNetRequest` redirect of `*://*/*.md` to the viewer     | Markdown links on the web            | Host permissions to fetch the document, plus `web_accessible_resources` for the viewer page. Adds network permissions the extension does not otherwise need.               |
| Content script that renders `text/markdown` pages in place         | remote Markdown                      | Host permissions on every site, a second rendering path to keep in sync, and the "Read and change all your data" install warning.                                          |
| Native host / OS file association launching `chrome-extension://…` | true "default app" behaviour         | Installer, code signing, per-OS packaging — out of scope for a zero-install offline extension.                                                                             |

Anything that changes the permission set must update the manifest, section 10
(security model) and the README privacy section in the same change, so the
permission claims in the docs stay accurate.
