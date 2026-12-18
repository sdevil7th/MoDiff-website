# Private hosting for MoDiff Web 0.4.0-beta.3

Historical deployment record only. Use [local development](DEVELOPMENT.md) for current testing. The results below describe the beta.3 baseline. Its old packaging command predates the mandatory edition argument.

17 December 2026 · The third private deployment uses the same Site and browser origin. The ChatGPT Sites access list still has one owner, with no additional users or groups. No invitations or custom DNS changes accompanied this update. To open it, follow the private link, choose **Continue with ChatGPT** and sign in as the owner. Follow the [first-session guide](RELEASE-BETA.md#a-first-session) once Studio opens.

## What changed

The [previous static deployment](PRIVATE-BETA.md) treated `_headers` as a downloadable file. In particular, the HTML fallback could not enforce [frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors). The new [packager](scripts/site-worker.mjs) builds a read-only Worker from the audited release. Sites still authenticates visitors. The Worker has no new login code, external requests, secrets, storage bindings or upload routes. It serves a fixed set of files behind that access check.

The [shared header definitions](scripts/headers.ts) supply Content-Security-Policy, Referrer-Policy, Permissions-Policy, X-Content-Type-Options and X-Robots-Tag. Both the outer page and Studio restrict frame ancestry to the same origin. Studio retains its narrower connection and script rules. Responses also carry `X-Frame-Options: SAMEORIGIN` and `Cache-Control: private, no-store, no-transform`. This fetches site resources again on reload. Model caching and draft storage remain under browser control.

Every file is embedded in the Worker, compressed when beneficial and decoded on demand in bounded chunks. The WASM file retains its MIME type. The Worker accepts GET and HEAD, returns 405 for other methods, and serves the reviewed recovery document with status 404 for unknown paths. The Site gateway handles its own authentication routes and the 401 sign-in screen. The application's header checks cover responses after access is granted.

## Evidence

- The unchanged release contains 390 files totalling 37,789,959 bytes. Its build digest is `4b40dd35311b7681f587ccc0c9ced544eeba1e13c667d89ee563ac44accc072a`. The standalone 28,525,118-byte module has SHA-256 `5590e7bc3a5881d1dc0715b951ee181dd50c089a48d0b3ed7ab138fc9512b9da`.
- An immediate spot check during the switch still saw the previous headers on robots.txt. After propagation, Windows, Mac and Strix each passed the strict live check for 390 canonical paths, nine direct HTML paths and the missing route. Each authenticated response matched the unmodified local bytes and all required headers. Each corresponding anonymous request returned the login page with HTTP 401. No challenge script normalization was needed.
- Fresh Chrome profiles on the three hosts and Edge on Windows loaded the guest screen for the home page, Studio, Playground and a catalog file. Each offered the Site's sign-in route with the correct return path. Authenticated browser tests verified the embedded editor loaded, while an unrelated page failed to embed the root or editor. A local control reproduced the unwanted embedding when the frame ancestry rule was removed.
- The local cookie rehearsal passed in all four browsers against the exact Worker. The login page denied access first. A disposable HttpOnly cookie enabled the editor, draft save and reload, catalog and direct Studio entry. Clearing that session returned the page and catalog to HTTP 401. This is a rehearsal of the browser behavior. Only an interactive owner test can verify the external identity flow.
- The three Chrome browsers and Windows Edge passed Studio editing, prompt recovery, export checks, cancellation, retry, offline edits and local upgrade/rollback checks. On Windows the desktop queue produced identical previews from JSON and PNG imports. The first local rollback runs on Edge and Strix required a serial rerun and the missing 256 px fixture respectively. Both reruns passed. The live Site stayed on the current deployment.

## Empty-cache tests

New isolated Chrome profiles checked empty Cache Storage, IndexedDB and local storage before each model group. Only the deliberate second vision run reused its matching profile, with external HTTPS blocked. The initial generation and upscale times include model transfer and setup. These individual observations used shared network connections.

| Chrome machine | First 512 px | Repeat 512 px | 768 px | 1024 px | 2× upscale |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows RTX 4080 | 588.413 s | 3.688 s | 7.780 s | 12.514 s | 601.947 s |
| Mac mini M6 | 556.161 s | 18.940 s | 36.927 s | 66.586 s | 459.634 s |
| Ubuntu Strix Halo | unavailable | — | — | — | unavailable |

Each GPU machine generated five images. The last 1024 px image used the original seed again and took 11.926 s on Windows and 66.583 s on Mac. Each matched its own earlier beta.3 PNG byte for byte. Both 256 px to 512 px upscales completed on the first attempt and matched the previous outputs. Strix remained on default graphics settings with no available hardware WebGPU adapter. Edge received the smaller browser, session, cancellation and device checks.

All seven CPU tools completed on the three Chrome machines. Object detection, background removal and text recognition completed again without model transfers. Each machine identified the boat. Windows and Strix read the handwriting as **A blue lake**. The Mac returned **A bluelake.** on both runs. The same speech sample produced a wording error on each machine. Keep the manual review step.

## Reproduce and deploy

Use the website checkout, Node 24, Chrome and the pinned dependencies. Retain the checked manifest outside the web root. A fresh build needs the same pinned Studio and gallery inputs. For a new candidate, use `node scripts/release.mjs --out output/new-candidate/manifest.json` and review it before using it as the reference.

```sh
npm run verify
node tests/site-worker.mjs
node tests/private-frame.mjs
node scripts/release.mjs --check output/hosted-beta.3/manifest.json
node scripts/site-worker.mjs dist output/hosted-beta.3/manifest.json output/candidate.mjs
node tests/site-worker.mjs output/candidate.mjs output/hosted-beta.3/manifest.json
node tests/owner-session.mjs --rehearse output/candidate.mjs
```

Use a new output filename each time. The CI workflow runs the Worker and framing checks independently after `npm run verify`. Changing npm script strings can change the browser bundle because it includes package metadata. The manifest check caught that during this change. Keeping the extra checks in CI restored the reviewed application digest.

1. Open the existing owner-only Site with its supported source helper. Check the audience and save a copy of the last verified configuration. Keep the project ID and remove the static entry from the hosting manifest. The private deployment checkout keeps the reviewed static inputs outside its deployable directory.
2. Put the generated module at `dist/server/index.js` in that checkout. Validate this exact copy with the Worker test. Use the Sites helper for packaging and owner-private deployment. The deployable archive contains the Worker and hosting manifest only. Never include profiles, fixtures, models, receipts, credentials or test scripts. Avoid deploying the standalone static ZIP on this host.
3. Confirm the private audience again. Run the command groups below in isolated QA copies. See the [fixture list](PRIVATE-BETA.md#reproduction). Use separate fresh directories for new cold runs. The vision replay deliberately reuses the immediately preceding vision profile. The model tests transfer several gigabytes. Keep Strix on the passive path.

```sh
# Each Chrome machine
node tests/private-login.mjs https://YOUR-SITE.chatgpt.site
node tests/private-run.mjs preflight
node tests/beta-rollback.mjs ../beta1/dist dist

# Windows and Mac
node tests/private-run.mjs inspect gpu framing studio cancel generation upscale tools vision cached

# Strix
node tests/private-run.mjs inspect passive framing studio cancel tools vision cached

# Paired desktop checkout on Windows
node tests/private-run.mjs desktop

# Additional Edge checks on Windows with PLAYWRIGHT_CHANNEL=msedge
node tests/private-run.mjs inspect gpu framing studio cancel

# Separate interactive owner check in ordinary Chrome
node tests/owner-session.mjs https://YOUR-SITE.chatgpt.site
```

Replace the example origin with the exact private origin, without a trailing slash. The private runner accepts the authorized service credential and matching origin only through private standard input. It supplies service access to same-origin GETs with redirects disabled. The guest and owner tests use no service access. The owner test opens a fresh, visible Chrome window. The owner signs in manually and leaves the tab open. The test uses a synthetic draft, verifies reload and direct access, then signs out of that isolated Site session and checks both routes deny access again. It saves no login screenshots, cookie values or authentication parameters.

The live owner receipt is `output/private/owner-session.json`. Require `complete: true`, `rehearsal: false`, a matching build, the expected private origin, restored draft and 401 after sign-out for both the site and the catalog. A guest response alone is insufficient. The distinct `session-rehearsal.json` contains local test data only.

## Release controls

Keep the owner session result separate from service access, guest denials and the loopback rehearsal. Require successful owner login and logout, unchanged access, clean preflight, framing, cold runs and a separate audience decision before inviting anyone. For rollback, keep a working private Worker and matching release. If the only previous option is the older static configuration, keep access restricted and restore the header-capable Worker before extending access. Preserve the origin and browser storage.
