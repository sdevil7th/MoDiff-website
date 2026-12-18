# MoDiff Web 0.2 | 16 December 2026

The local build passed workflow authoring and all four CPU tools on three machines. Windows and macOS also completed generation and upscaling. **Linux Strix Halo GPU inference failed.** The web app now declines that browser and adapter combination. This is a local preview. No domain, deployment, repository remote or cloud instance was created.

## Live browser measurements

Identical production artifact SHA-256 `63cf70eee889b3b0c3affa9ed29df7a8cf03a6f19bce7471f3cd2e4807c6e913`, computed from sorted relative paths and per-file SHA-256 via [buildId](tests/browser-options.mjs). The transfer archive including the tests and fixtures was verified on each remote host before extraction. Its digest was `b4c7eaf426f7947c2c2135606a25d0b659673092d0cd381b6c3089270a3bdf7e`. Node 24.12.0 and Playwright 1.61.1 used isolated profiles and loopback-only test servers.

| Environment | Browser | GPU path |
| --- | --- | --- |
| Windows 11 Pro · RTX 4080 16 GB | Chrome 159.0.8154.59 | Real WebGPU, sandbox enabled |
| Mac mini · Apple M6 | Chrome 159.0.8154.107 | Real WebGPU through Metal, sandbox enabled |
| Linux · Strix Halo · Radeon 8060S | Playwright Chromium 149.0.7827.55 | RADV 26.0.8, hardware Vulkan adapter identified, device lost |

### Observed times in seconds

| Action | Windows | Mac mini | Strix Halo |
| --- | ---: | ---: | ---: |
| Studio generation, first result with files already cached | 30.143 | 48.499 | Device lost on initial test |
| Same loaded model, seed 822 | 12.611 | 39.421 | — |
| Same loaded model, seed 821 | 12.523 | 38.866 | — |
| Upscale 256 × 256 → 512 × 512, files cached | 30.372 | 21.508 | Withheld after reset |
| Predict depth | 3.443 | 2.859 | 2.867 |
| Describe image | 5.974 | 5.385 | 5.396 |
| Improve prompt | 3.967 | 2.366 | 3.378 |
| Transcribe audio | 2.452 | 1.356 | 1.872 |

These are end-to-end browser observations from the final build. The first row includes pipeline setup with previously downloaded files. The two repeats use a resident generator. The upscaler creates a new worker. CPU timings include opening the tool, reading and verifying cached files, preparing inputs and receiving the result. No results were imputed. These samples cannot establish native Python speed, quality equivalence or hardware rankings. For comparison, earlier network-inclusive Bonsai runs took 760.44 s on Windows and 499.14 s on the Mac. Upscaling varied considerably between sessions. A first visit on another origin has its own downloads.

Studio used a positive prompt about a red sailboat on an alpine lake, Bonsai Image 2-bit, four steps and 1,024 × 1,024 output. The test copied text through the real editor, confirmed consent, changed seeds, released GPU memory, downloaded a PNG, sent it to Media Input, compared its bytes and reloaded auto-saved results from Library. The seed-821 PNG matched its own Studio input on both machines. Repeated runs on the same hardware produced the same hashes. The two machines gave visually similar images with different bytes.

| PNG | RTX 4080 SHA-256 | M6 SHA-256 |
| --- | --- | --- |
| Bonsai, seed 821 | `6fe4126d09c6be740df64be1972d362c12c39e103f4e65bdf395d271c261298d` | `b745606f9b2305c643d0f6e3d90e57246e22f6a148269c2b685363a25da1407c` |
| Kandinsky, 2× and creativity 4 | `37ee504926ed051c57f6befbabba45aafb24d059c17f81ec4d1bb8310391a9af` | `203728a3ce8ada07420e94c5fb09aa990a2c77f1cadf8725bc6c2e5583ea5bca` |

The CPU and upscale tests used the same Windows-generated source on each machine. All four Transformers.js tasks returned usable data. The caption recognized the sailboat. The depth output was a 1,024 × 1,024 PNG. The synthetic speech included “calm lake.” Whisper returned “comic lake,” “com lake” or “com-link.” Prompt suggestions also varied and sometimes invented details. Output is editable and requires a user action before replacing a prompt.

### Strix Halo limitation

The host's standard headless configuration lacked a suitable hardware adapter. Its sandboxed Chromium launch was unavailable under the existing user namespace policy. The isolated Linux test used Playwright's default unsandboxed launch and explicit Vulkan/ANGLE selection for a trusted local build. No browser or OS settings were changed. This is a diagnostic exception, unsuitable as user setup guidance.

The initial real generation reached `VK_ERROR_DEVICE_LOST`. The kernel recorded a graphics queue timeout in Chromium, then a successful automatic ring reset. No generated image was recorded there. We stopped GPU inference on that configuration. Chromium exposed only vendor and architecture, so the check covers Linux Chromium 149 with AMD RDNA 3, potentially including unaffected adapters. The final test verified the warning, disabled upscaling and continued authoring and CPU operation. A later browser and driver need a separate hardware test before broader support claims.

## Reproduction and coverage

From the website root, run `npm ci --ignore-scripts --no-fund --no-audit` and `npm run verify`. Verification also passed in a clean standalone source copy with no sibling repositories. That build fetched both pinned public Git objects and used eight local previews. The matched development pair provided 198. The standalone artifact has a different digest because of its smaller gallery. An initial standalone launcher wait expired once. Three diagnostic launches and repeat full runs passed after the test timeout was increased to 30 seconds and request failure logging added.

| Command | Verified |
| --- | --- |
| `npm run check` | ESLint, 29 Node checks, TypeScript, static production build, artifact integrity, notices and routes |
| `node tests/starters.mjs` | All 56 task starters inspected and exported in native stores. All 31 with eligible image inputs accepted a simulated upload and Undo. Seven nested drafts refused export with a temporary image attached. |
| `npm run test:browser` | Chrome and Edge on Windows, actual editor, keyboard and consent handling, local saves, denied storage, PNG transforms, image replacement, cancel, Undo, unchanged layout and wires, partial cache removal |
| `node tests/browser.mjs`, `node tests/studio.mjs`, `node tests/integration.mjs` | Same production artifact on both remote hosts with `MODIFF_TEST_DIST=1`. Used `--expect-gpu-guard` for the last command on Strix. |
| `node tests/live.mjs --live` | Initial Playground consent, generation, download, release and Studio transfer on Windows and Mac. The first Mac transfer timed out before the readiness fix. |
| `node tests/live.mjs --live --studio` | Final live Studio flow, two loaded-model repeats and auto-save on Windows and Mac |
| `node tests/tools-live.mjs --live --speech --generated` | Four real CPU tasks, cached status, download and explicit text review in the production UI on all three machines |
| `node tests/scale-ui.mjs --live` | Actual 2× browser upscaler, output dimensions and downloaded PNG on Windows and Mac |
| `node tests/handoff.mjs --slow --previous-output` | Chrome on Windows, generated source, desktop import and explicit run for native JSON and metadata PNG |
| `$env:PLAYWRIGHT_CHANNEL='msedge'` then `node tests/handoff.mjs --slow` | Edge on Windows, bundled source, desktop import and explicit run for both formats |

Live runs require several GB of storage and a working network on first use. Run one test at a time per machine. `node tests/live.mjs --live` provides the generated PNG. See [speech fixture creation](src/assist/README.md). `node tests/upscale-live.mjs --live --generated` creates the small upscale fixture. The UI test uses `output/upscale/input.png`. Handoff needs the pinned backend revision in a sibling checkout and a prepared environment. The test restricts the temporary backend to loopback in its own archive. The website never controls the desktop process.

### Additional regressions and visual review

- A late node catalog could admit an image before Studio was ready. Cold-start probes on Windows passed 20 Chrome and 20 Edge transfers with ordinary and delayed registries, catalogs and other startup data. An early Edge test also exposed slight changes when decoding the same lossy gallery picture twice. A single PNG conversion now supplies preview transfer and download.
- The first inventory check exposed three removal buttons after four successful CPU jobs. The caption loader skips an optional chat template. Inventory now checks the actual revision and file set and permits removal after an interrupted download. The isolated remote profiles removed all four CPU models and the GPU test weights through the UI. The Mac's saved result remained after model removal.
- The browser suites exercise 320, 390, 768, 1,024 and 1,440 pixel widths. Manual screenshot review covered the launcher, Studio drawer and generated image, phone layout, gallery, model list, Library, replacement prompt and actual outputs. Narrow viewports simulate screen sizes. Physical phones, screen readers and a public HTTPS origin remain untested.
- Native desktop handoff verified layout, typed wires, settings, source bytes, deliberate relinking, queue receipts and persisted previews. Both formats produced 512 × 512 for the generated square and 512 × 341 for Pine Lake with contain and Lanczos. An earlier connection-close warning disappeared after allowing idle HTTP connections to drain.

## Desktop client regression checks

The client checks used an isolated archive of `ac6abb6194ce08749a747d53bdd8d7a7abaa9e6b` with only the four authored client files overlaid. The paired backend was `e24fabb9abdc4d865858c9772d10907180585821`. Concurrent unrelated work was excluded. No backend source or packaged desktop app was changed. Backend testing here was confined to the real import and media processing path.

- `npm ci --ignore-scripts --offline --no-fund --no-audit`, `node --test scripts/website-authoring.test.mjs` and `npm run check` passed. Six focused authoring tests passed. Full check totals were 5,503 passed, 170 skipped, zero failed. A prior hydration timeout passed on retry. The final desktop production JS contained no authoring bridge identifiers.
- `npm run check:ui` passed all 26 shared controls. The initial serial run exhausted Vite memory after 119 mocked cases. Isolated servers then covered remaining tests in batches of at most 25. The list was obtained with `node_modules/.bin/playwright.cmd test tests/e2e/studio-mocked/studio-mocked.spec.ts --list --reporter=list`. Batches used `node_modules/.bin/playwright.cmd test --test-list ../ui-121.txt --output=test-results-121` with the corresponding numbered list, `MODIFF_REUSE_FRONTEND_SERVER=0` and `NODE_OPTIONS=--max-old-space-size=3072`. Case 120 ran alone. Cases 148, 158, 185, 187, 190, 240 and 372 passed on isolated retries. All 410 distinct titles and file positions were matched to passes. This was a combined result across runs.
- The grouped export restriction affects `character_animate`, `character_replace`, `flf2v`, `image_to_video`, `image_to_video_with_audio`, `reference_to_video` and `reference_to_video_with_audio`. Remove temporary nested media before exporting these drafts. Full workflow execution stays on desktop.

Earlier measurements are preserved in the [0.1 verification record](VERIFICATION-0.1.md).
