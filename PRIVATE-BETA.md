# MoDiff Web 0.4.0-beta.3 · Original static hosting test

**Historical results.** The [current private deployment](PRIVATE-HOSTING.md) replaces the original static host configuration and fixes the HTTP policy failure below. The original measurements, failed preflight and static ZIP remain available for comparison.

**17 December 2026 · Owner testing only. Invitations on hold.** The HTTPS preview uses the existing owner's ChatGPT account. Open its private link and choose **Continue with ChatGPT**. In Studio, open **Quick start** to explore, or choose **Text to image → Generate → Use Studio prompt** on a supported GPU. Review the model size before confirming. Follow the [first-session guide](RELEASE-BETA.md#a-first-session) for export and desktop use.

## Hosting and access

The static deployment uses an owner-only ChatGPT Site at its root with a real 404 page. The second private deployment is beta.3. No groups, additional accounts or external visitors were on the access list. No public domain changes or invitations were made. Only the frozen site and hosting configuration went to Sites. Development files, test records, models and media fixtures stay outside the deployment.

- **Access passed.** Anonymous GETs for 390 canonical paths, nine literal HTML paths and a missing route returned 401 and the sign-in page. The tests inspected the responses for login text and checked for leaked application markers. Authorized requests returned 200 for all canonical paths and the expected 404 for the missing route. JS and WASM MIME checks passed.
- **Content passed with a documented difference.** 381 files matched byte for byte. Each of nine HTML responses included a provider challenge script before the closing body tag. Removing that insertion for comparison recovered the expected hashes. The browser's document policy blocked the injected inline script. Keep script execution restricted. Reinspect any change to the provider insertion.
- **HTTP policy failed.** The host serves the file `_headers` without applying it. All 391 checked responses lack the configured CSP, Referrer-Policy, Permissions-Policy, X-Content-Type-Options and X-Robots-Tag. The HTML includes early policy and referrer metadata. [Frame ancestry requires an HTTP response policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors). Studio needs same-origin embedding. Keep `frame-ancestors 'self'` on both documents. Prefer a host configuration that applies [the supplied policies](scripts/headers.ts) directly. Repeat the full checks after any hosting change. A new origin starts with independent Library, draft and model storage.
- **Sign-in still needs an owner walkthrough.** Hosted tests used authorized service access scoped to same-origin GETs, with redirects disabled. The browser received application responses without the test credential. The normal signed-out login screen was checked separately. In the local regression test an HttpOnly cookie took a protected Studio catalog request from 401 to 200. Before extending access, verify interactive sign-in with the owner, reload a saved draft, open Studio directly and confirm signed-out access is denied again. Service access does not exercise that login flow.

The browser loads the editor from `/studio/`. The editor now sends same-origin cookies when fetching protected catalog snapshots and rejects redirects for those requests. Model transfers still go directly to the approved Hugging Face hosts after confirmation. Desktop execution remains separate.

## Live browser tests

Each Chrome machine opened the live origin in a sandboxed, isolated browser. Each cold group started with empty Cache Storage, no indexed databases and no local storage entries. The browser tests checked the secure context and observed network transfers for inference. Generation, upscaling, the four general tools, the three vision tools and the cancellation test all used separate profiles. Only the deliberate vision replay reused the previous vision profile. Ordinary browser profiles and personal model caches were untouched.

| Machine | Chrome | First 512 px | Repeat 512 px | 768 px | 1024 px | General and vision tools |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Windows RTX 4080 | 159.0.8154.60 | 481.703 s | 3.640 s | 10.016 s | 14.250 s | 7/7 |
| Mac mini M6 | 159.0.8154.107 | 365.157 s | 19.006 s | 41.109 s | 67.324 s | 7/7 |
| Ubuntu Strix Halo | 159.0.8154.107 | unavailable | — | — | — | 7/7 |

The first result includes downloading and loading Bonsai. Later results used the same loaded model. These are individual observations on shared network connections, unsuitable for ranking cold GPU speed. The sequence used seed 821 first, seed 822 for the three repeat sizes, then seed 821 at 1024 px (11.934 s on Windows, 66.544 s on Mac). Each final PNG matched its Studio input byte for byte. Library save and reload passed. This test measured the web version only.

**2× upscale.** Network errors interrupted the initial downloads on both machines. The Windows Wi-Fi event log also recorded a disconnection. Each retry started in a new empty profile and downloaded the separate 4.4 GB model. The 256 px image yielded a 512 px PNG in 578.424 s on Windows and 728.017 s on Mac. Both retained the red sailboat, lake and mountains on visual inspection. The timings exclude the interrupted attempts.

**CPU tools.** These times include first downloads for each tool, in seconds. The four general tools ran as a group. The final three ran as a separate group and then replayed with external HTTPS blocked and zero model requests.

| Operation | Windows | Mac | Strix |
| --- | ---: | ---: | ---: |
| Predict depth | 10.499 | 39.756 | 8.397 |
| Describe image | 39.038 | 53.837 | 43.569 |
| Improve prompt | 29.755 | 13.511 | 23.973 |
| Transcribe audio | 9.530 | 5.906 | 10.975 |
| Detect objects | 22.748 | 14.438 | 25.104 |
| Remove background | 16.158 | 10.924 | 16.969 |
| Read text | 11.155 | 6.919 | 13.920 |

Each detected the boat and produced cutout and mask images. Windows and Strix read **A blue lake** exactly. Mac returned **A bluelake.** on both runs. The tests require exact OCR on Windows and Strix and check editable text and normalized content on Mac. All transcripts misheard a word. Review and correction are part of the workflow.

Chrome on Strix returned no hardware WebGPU adapter. Its tests stayed on normal browser settings with passive detection only. Follow [Strix Halo precautions](STRIX-HALO.md). No inference claim extends to Linux GPUs, Safari, mobile hardware or the unavailable AMD cloud instance.

On all three machines and Windows Edge 159.0.4402.55 the editor opened the four-node starter, retained the saved prompt on reload, exported the correct graph, reset PNG metadata consent and kept the prompt out of feedback. The test saw no model requests during this flow. A separate run stopped a real model download after a weights request, preserved edits, retried to a depth map and edited the loaded page offline. Edge also passed three small GPU calculations. Full generation and upscaling were tested in Chrome.

On Windows the paired desktop importer opened both a JSON draft and a PNG with an explicitly embedded workflow. Relinking the same generated PNG and running both through the desktop queue produced identical 512 px outputs. The native test used a saved fixture identical to the final Windows generation.

## Reproduction

Use Node 24, a current Chrome and the pinned dependencies. Keep the site root and the test area separate. Set up the [local build and fixtures](VERIFICATION-BETA.md) before the opt-in checks. The build digest was `4b40dd35311b7681f587ccc0c9ced544eeba1e13c667d89ee563ac44accc072a` for 390 files and 37,789,959 bytes. The static ZIP SHA-256 was `e4d12a53136b2ca81b786fed06c043f93ce754f8ab4371dab8b8b6b849fd753f`. Compare the extracted directory and digest before a deploy. Keep all test bundles and logs private.

```sh
npm run verify
node scripts/release.mjs --check output/hosted-beta.3/manifest.json
node tests/beta-https.mjs output/hosted-beta.3/unpacked output/hosted-beta.3/manifest.json
```

Run the following commands from separate fresh QA copies with the verified files under `dist/`. Supply one JSON line on the runner's private stdin containing `origin` (the exact private HTTPS origin without a trailing slash) and `token` (authorized Sites service access). Never place the secret in command arguments, logs, app configuration or the web root. The runner supplies `--private` and the live-test flags. Executing these tests approves several gigabytes of downloads. Use one model suite at a time per machine.

Provide the same previously generated sailboat PNG at `output/playwright/live/bonsai-821.png`, handwriting sample at `output/v03/vision/text.png`, synthetic speech at `output/assist/voice.wav` and 256 px PNG at `output/upscale/input.png`. Start with no `output/private/vision-profile` in the QA copy. Repeat a cold vision run in another fresh copy. Use `cached` only after `vision` in the same copy.

```sh
# Full inventory and independent strict policy check on Windows
node tests/private-run.mjs check
node tests/private-run.mjs preflight

# Chrome on Windows and Mac
node tests/private-run.mjs inspect gpu studio cancel generation upscale tools vision cached

# Chrome on Strix Halo
node tests/private-run.mjs inspect passive studio cancel tools vision cached

# Windows, from the website checkout paired with desktop MoDiff
node tests/private-run.mjs desktop
```

The commands can be split at task boundaries. For the extra Windows smoke run set `PLAYWRIGHT_CHANNEL=msedge` for `gpu studio cancel`. The strict preflight returns exit code 1 for this deployment and records missing or changed response headers in `output/private/preflight.json`. It checks the same access and integrity conditions as `check`. A successful functional test alone cannot clear this hold.

The final local gate passed all 51 tests, 56 native starter checks, 31 image inputs with Undo, seven nested export guards and ten browser suites. The unpacked site passed 390 local TLS, hash and response header checks. The web application build digest stayed unchanged through the final test-only additions.

## Rollback and release decision

Run `node tests/beta-rollback.mjs <extracted-previous-release> dist` on the same loopback origin. The beta.1 → beta.3 → beta.1 rehearsal passed on all three machines. Windows also passed beta.2 → beta.3 → beta.2. The saved prompt and original and newly saved Library entries survived with their PNG bytes intact. These were local rehearsals. The live deployment stayed on beta.3.

Keep the audience restricted until preflight and the interactive login check pass. Review external framing, recheck the access list and rerun cold tests against any replacement origin or changed release before inviting anyone. If a regression affects the owner, restrict access and restore a verified private version on the same origin or take the preview offline. Recheck access and recovery before reopening. Avoid clearing anyone's storage.
