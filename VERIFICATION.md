# MoDiff Web 0.3 verification · 16 December 2026

The same packaged site generated real images on the Windows RTX 4080 and Mac mini M6. It ran all seven CPU tools on both machines and Ubuntu Strix Halo. The Linux browser exposed no GPU compute path in this pass. No public release was made.

The production digest is `6a686c37e2f81ed3e66b147a01cf0a5621366d16568ce81c6f6bd337a6a3520d`, calculated from sorted paths and file hashes by [buildId](tests/browser-options.mjs). The transferred archive with test fixtures was verified on both hosts before extraction against SHA-256 `971b97f77201d449925b0f3b3f9ae94844b544e4fcc95dca5e58bc12798a5429`. We subsequently updated test scripts for extra Insert and device checks. Those scripts are outside the served site.

## Live GPU observations

Times are in seconds from the UI action to the result. The first run includes worker setup and the compute check with cached model files. The following rows use a resident pipeline with a common prompt about a red sailboat. Switching resolution can add preparation time. These are individual observations on working machines, not a statistical ranking.

| Bonsai Image 2-bit · four steps | RTX 4080 · Chrome 159.0.8154.60 | Mac mini M6 · Chrome 159.0.8154.107 |
| --- | ---: | ---: |
| First 512 × 512, seed 821 | 20.297 | 69.386 |
| Loaded 512 × 512, seed 822 | 3.679 | 19.085 |
| Loaded 768 × 768, seed 822 | 8.098 | 36.924 |
| Loaded 1024 × 1024, seed 822 | 12.108 | 66.642 |
| Repeat 1024 × 1024, seed 821 | 11.857 | 66.772 |
| Separate Kandinsky upscaler, 256 → 512 | 20.956 | 41.818 |

The Mac's initial network-inclusive runs, before the Quick start build, took 329.957 s for a 512 px Bonsai image and 708.249 s for upscaling. Smaller images still require the same model files. The live runs verified decoded dimensions, 512, 768 and 1024 Library metadata after reload, PNG download, explicit GPU release and a byte-for-byte match at Studio Media Input.

| Result file | Windows SHA-256 | Mac SHA-256 |
| --- | --- | --- |
| 1024 px, seed 821 | `6fe4126d09c6be740df64be1972d362c12c39e103f4e65bdf395d271c261298d` | `b745606f9b2305c643d0f6e3d90e57246e22f6a148269c2b685363a25da1407c` |
| 2× upscale | `37ee504926ed051c57f6befbabba45aafb24d059c17f81ec4d1bb8310391a9af` | `203728a3ce8ada07420e94c5fb09aa990a2c77f1cadf8725bc6c2e5583ea5bca` |

These numbers measure the website using [Diffusers.js](https://github.com/huggingface/diffusers.js) preview.1. The separate Python comparison used DreamLite Mobile and measured library calls through decoding. Using that number as a Python baseline for this Bonsai UI test would mix different models and timing boundaries.

## Live CPU observations

[Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 ran in a WASM worker. The table uses seconds per tool. Chrome used populated model caches. The three new tools also ran in Chrome with external HTTPS blocked. Firefox started with an empty temporary profile and downloaded files. CPU and GPU checks sometimes overlapped. Compare functionality across machines, and keep cache state and other workload in mind when reading times.

| Operation | Windows Chrome | Mac Chrome | Strix Halo Firefox 161 |
| --- | ---: | ---: | ---: |
| Predict depth | 2.943 | 5.902 | 7.357 |
| Describe image | 5.961 | 11.471 | 31.098 |
| Improve prompt | 4.475 | 4.377 | 14.421 |
| Transcribe audio | 1.914 | 2.356 | 5.600 |
| Detect objects | 16.780 | 23.014 | 16.466 |
| Remove background and create mask | 5.437 | 12.925 | 17.458 |
| Read text | 1.386 | 2.378 | 7.638 |

All three recognized a boat and returned a cutout and grayscale mask at 1024 × 1024. The isolated Windows test compared each alpha value against the mask. The mask retained parts of the mountains. A gallery fox was labelled as a dog in an earlier run. Detection has a limited vocabulary.

The same synthetic handwriting fixture read “A blue lake” on Windows and Strix. Mac returned “A bluelake.” The original exact assertion failed on Mac. A cached repeat reproduced the same spacing and punctuation difference. The UI test now reports the raw text and exact-match flag separately and verifies correction before Apply. It requires the right letters, allowing differences in spaces and a trailing period. Use `--strict-ocr` to require exact spacing and punctuation. This sample cannot establish real handwriting quality. All three transcriptions substituted another word or sound for “calm.”

## Strix Halo

- The [earlier test](VERIFICATION-0.2.md) saw an AMD graphics ring timeout and recovery. The website keeps the Linux Chromium 149 and AMD RDNA 3 guard. This pass did not force Vulkan, relax AppArmor or disable a browser sandbox.
- Ubuntu 26.04 denied sandbox startup for Playwright Chromium 149 and 151. Stock sandboxed headless Firefox 161 with geckodriver 0.37.1 opened the four-node starter, kept Run disabled, displayed the fallback and ran the seven CPU tasks. There was no new graphics reset in the reviewed kernel log. This does not qualify hardware WebGPU.
- The maintenance check identified the running `7.0.0-44-generic` kernel and Mesa `26.0.8-1ubuntu0.3`. A newer kernel was already installed. `apt-get -s --no-remove install --only-upgrade mesa-vulkan-drivers` proposed 12 updates and two dependencies, including Mesa `26.2.4-1ubuntu1~26.04.1`, with zero removals. The system required interactive administrator authentication. No package update, configuration change or reboot took place. See [maintenance and retest steps](STRIX-HALO.md).

## Storage and build review

The Models page detected all seven cached CPU models in Windows test profiles. It counted 3.30 GB across three Bonsai components and 4.41 GB across two upscaler components. These figures reflect stored byte ranges. Shared files and future range requests can still require network access. On Mac the Models page removed all seven CPU models and both GPU model caches in dedicated test profiles. After reload the previously saved Library result remained visible and workflow storage keys were unchanged.

The archived client build still warns about large bundles and ineffective dynamic imports. These are startup performance concerns. The static checks passed.

## Checks and reproduction

Use Node 24.12.0, Playwright 1.61.1 and a sandboxed browser. Start in the website root. All servers bind to loopback. Real model tests are opt-in, use dedicated profiles and can download several GB. Keep model caches, logs, generated media and machine-specific records outside Git.

| Command | Evidence |
| --- | --- |
| `npm run verify` | Passed ESLint, 40 unit and contract tests, TypeScript including the patched Studio archive on a fresh build, production bundle and static checks, 56 starters, 31 input/Undo cases, seven nested export guards and eight Chrome suites |
| `npm ci --ignore-scripts --no-fund --no-audit` then `npm run verify` | Standalone source copy without sibling repositories, fresh dependencies, existing pinned source cache. Passed with eight approved previews, digest `a1933d7218c3aa0e64e26d1e5f03724af0ad995d3bead21ea4c2519c332f9056`. The main build had 198 approved previews. |
| `$env:PLAYWRIGHT_CHANNEL='msedge'` then `npm run test:browser` | All eight UI suites passed on Edge 159.0.4402.55. Clear the variable for Chrome. |
| `node tests/device-check.mjs --compute` | Three real shader readbacks each in Windows Chrome, Windows Edge and Mac Chrome. No model downloads. No live Edge model claim. |
| `node tests/gpu-browser.mjs` | Simulated loss during generation and upscaling, explicit recovery, preserved source and sizes. No induced driver reset. |
| `node tests/live.mjs --live --studio --sizes` | Real Studio prompt, three sizes, resident repeats, PNG and Library checks on Windows and Mac |
| `node tests/scale-ui.mjs --live` | 2× upscaler, real 512 × 512 PNG on Windows and Mac |
| `node tests/tools-live.mjs --live --speech --generated` | Four CPU tools on Windows and Mac with prompt review |
| `node tests/vision-live.mjs --live --generated` then repeat with `--cached` | Three new CPU tools including detection boxes, mask download and editing suggested text. Windows passed `--cached --strict-ocr`. Mac exact OCR differed as described above. |
| `python3 tests/firefox-check.py --live` | Desktop Linux host, sandboxed headless Firefox. Real CPU models, fallback status, Studio and dimensions. File input events were supplied through local WebDriver. |
| `node tests/handoff.mjs --slow --previous-output` | Chrome test using a previous Bonsai image. Real isolated desktop imports from JSON and draft PNG with explicit relinking and queue execution. Both resized output files matched `627b452775b393c6819e88bc6ddb57c7aa67ac4158d653e562feb3d473390bf3`. |
| `$env:PLAYWRIGHT_CHANNEL='msedge'` then `node tests/handoff.mjs --slow` | Edge gallery-source test. Both desktop outputs matched `b0f0edc44b48cab0d1f649d6a4947a58b016e906f72f89b4f2963ee02fb77fd6`. |

The Mac ran `node tests/browser.mjs`, `node tests/studio.mjs`, `node tests/integration.mjs`, `node tests/shortcuts.mjs`, `node tests/model-storage-browser.mjs`, `node tests/gpu-browser.mjs` and `node tests/start.mjs` against the transferred site with `MODIFF_TEST_DIST=1`. The separate source-based Library harness ran on Windows. Layouts were tested at 320, 390, 768, 1024 and 1440 px. Visual review included Quick start, the narrow model inventory, prompt and media toolbars, generation and segmentation. Physical phones, assistive technologies and a public HTTPS origin remain untested.

To recreate the fixtures, `node tests/live.mjs --live` supplies the sailboat, `node tests/upscale-live.mjs --live --generated` supplies the small upscale input, and the [CPU notes](src/assist/README.md) cover synthetic speech and handwriting. Use the same fixture bytes across machines. Desktop tests require the paired backend checkout and environment. This pass changed only MoDiff-website. See the [prior native regression results](VERIFICATION-0.2.md#desktop-client-regression-checks) separately.
