# MoDiff Web 0.4.0-beta.1 verification

17 December 2026 · Local candidate · [Release checklist](RELEASE-BETA.md)

The candidate passed the checks below on all three available physical machines for the listed capabilities. Linux GPU inference remains out of scope for distribution due to prior [graphics resets](STRIX-HALO.md). No site was published. No DNS, desktop installation, GPU driver or global browser setting changed in this beta pass.

## Candidate identity

| Item | Result |
| --- | --- |
| Static tree | 390 files, 37,786,463 bytes |
| [Build digest](tests/browser-options.mjs) | `81d81c03b83adc0971958989f2bd5c7e6e8bb877984fd2fb8f15e2c5210be942` |
| Static ZIP | 21,455,094 bytes, SHA-256 `c27d6c443c133d6ad68856548075cd9b0770b8722f71d0a835a79fec17683b19` |
| Local 0.3 rollback tree | `463814d2087663b79c3fae71030b44072348e3afa40c9e6c5c23f3c6822a0ae7` |
| Test bundle SHA-256 | `c8c50eccc7fcf31421c66d3e061946359d9a99b9ae8ff767662c789657a9bdec` |
| Studio client | `e24fabb9abdc4d865858c9772d10907180585821`, 198 local previews |

The test bundle included fixtures and scripts. It is private. Both remote hosts verified the transfer and per-file manifest before testing. Additional harnesses were supplied separately. All three hosts matched the manifest again at the end. A clean offline dependency install in a separate directory reproduced the tree using the same prepared public assets. The release ZIP and previous local ZIP were extracted separately and their tree hashes verified.

## What ran

| Machine | Shell and Studio | CPU inference | GPU inference |
| --- | --- | --- | --- |
| Windows RTX 4080 | Chrome 159.0.8154.60 and Edge 159.0.4402.55, ten browser suites each. Native desktop imports on both. | All seven in Chrome | Chrome passed three compute probes, five generations, Studio transfer and 2× scaling |
| Mac mini M6 | Chrome 159.0.8154.107, ten suites | All seven, OCR spacing issue | Three compute probes, five generations, Studio transfer and 2× scaling |
| Ubuntu Strix Halo | Chrome 159.0.8154.107, ten suites. Firefox 161.0, Studio and fallback smoke. | All seven in Chrome and Firefox | No hardware adapter in stock headless Chrome. Firefox exposed no WebGPU. Passive checks only. |

One suite builds an isolated Library harness. The others use the packaged application or editor. The tests covered draft retention, navigation, source transfer, Undo, Library persistence, clipboard denial, opt-in downloads, storage denial and removal, keyboard access, narrow layouts, beta report review, editing and TXT download. The feedback test intercepts clipboard operations. It rejects network requests during composition. The cancellation test stopped a real worker at an intercepted first model request. Device loss and blocked Linux configurations used simulations. No risky browser flags or forced GPU runs were used.

Local HTTPS on each machine returned matching bytes and expected headers for all 390 paths. This checks the local server configuration and its certificate in a dedicated test client. Production host behavior, access restrictions and public TLS still need a protected preview.

### Live GPU timings

Seconds measured in the UI, with the same prompt and four steps for generation. Each cell is an individual run. The first generation starts with existing browser model caches and a new worker. Subsequent generations reuse the pipeline. Other browser checks ran during parts of the test.

| Operation | RTX 4080 | Mac mini M6 |
| --- | ---: | ---: |
| First 512 × 512, seed 821 | 21.458 | 55.045 |
| Loaded 512 × 512, seed 822 | 3.736 | 19.099 |
| Loaded 768 × 768, seed 822 | 6.979 | 46.194 |
| Loaded 1024 × 1024, seed 822 | 12.162 | 70.801 |
| Loaded 1024 × 1024, seed 821 | 11.845 | 66.580 |
| 256 × 256 → 512 × 512 upscale, including any downloads | 20.645 | 329.616 |

The Mac fetched several gigabytes of missing upscaler weights. The two scale times have different cache conditions. These observations measure browser use only. They cannot establish a speed ratio against Python Diffusers.

The final 1024 px PNG matched the bytes handed to Studio on each machine. Saved results and their prompts were present in Library after reload. Outputs differed between machines. Both matched the respective earlier local 0.3 outputs.

| SHA-256 | Windows | Mac |
| --- | --- | --- |
| Final image and Studio input | `6fe4126d09c6be740df64be1972d362c12c39e103f4e65bdf395d271c261298d` | `b745606f9b2305c643d0f6e3d90e57246e22f6a148269c2b685363a25da1407c` |
| Upscaled PNG | `37ee504926ed051c57f6befbabba45aafb24d059c17f81ec4d1bb8310391a9af` | `203728a3ce8ada07420e94c5fb09aa990a2c77f1cadf8725bc6c2e5583ea5bca` |

### CPU output and quality

All machines produced depth maps, captions, prompt suggestions, transcripts, object detections, cutouts and masks, and editable OCR. The same 1024 px sailboat, audio and handwriting samples were used. All detected a boat. Detection, segmentation and OCR repeated in Chrome with external HTTPS blocked and no model requests. The cached runs used a live loopback site.

The handwriting target was **A blue lake**. Windows and Strix matched exactly. The Mac returned **A bluelake.** on both passes. Speech also had wording errors. The tests demonstrated review and correction, with a strict OCR assertion on Windows and Strix only. Treat generated text as a suggestion.

### Save, upgrade and desktop transfer

- On all three machines an isolated profile kept a saved Studio prompt, original Library PNG and its prompt across 0.3 → beta → 0.3 on the same local origin. The beta-created Library entry also reopened in 0.3. Both downloaded PNGs matched the original fixture. Windows repeated this in Edge.
- Early automation could fill a field while the workflow was preparing, or navigate immediately after Save. The harness now waits for the canvas and verifies the saved entry before switching versions. Four additional Windows click, keyboard, save and reload passes retained the entered prompt. Wait for the editor to finish preparing and for the save to complete before leaving.
- Chrome and Edge imported native JSON and a workflow PNG into an isolated Windows desktop installation, explicitly relinked the source and executed both via the desktop queue with delayed registry loading. Each pair produced the same result for its source. Chrome used a previous PNG identical to this candidate's Windows output. Edge used a bundled example.
- The native starter checks covered 56 tasks, 31 image inputs with Undo and the [seven nested-media export restrictions](VERIFICATION-0.2.md#desktop-client-regression-checks). The desktop model catalog was not executed.

## Reproduction commands

Use Node 24.12.0, Playwright 1.61.1 and sandboxed installed browsers. From the website root, the following Windows checks passed. The clean install used the local npm cache in an isolated checkout of the build inputs. The separate TypeScript and Vite build used the already prepared assets. The source check used network access. The full gate used `HF_HUB_OFFLINE=1` with pinned inputs available.

```powershell
npm ci --ignore-scripts --offline --no-audit --no-fund
node scripts/gallery.mjs --verify-source
npm run verify
node scripts/release.mjs --out output/beta-0.4.0-beta.1/manifest.json
node scripts/release.mjs --check output/beta-0.4.0-beta.1/manifest.json
node tests/beta-https.mjs output/beta-0.4.0-beta.1/unpacked output/beta-0.4.0-beta.1/manifest.json
node tests/beta-rollback.mjs output/beta-0.4.0-beta.1/rollback output/beta-0.4.0-beta.1/unpacked
node tests/handoff.mjs --slow --previous-output
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm run test:browser
node tests/handoff.mjs --slow
node tests/beta-rollback.mjs output/beta-0.4.0-beta.1/rollback output/beta-0.4.0-beta.1/unpacked
Remove-Item Env:PLAYWRIGHT_CHANNEL
```

The source ledger matched eight pinned images and their credits. The gate passed lint, 48 tests with zero skipped, production packaging, the release audit, native starters and all ten browser suites. Use [the packaging instructions](RELEASE-BETA.md#freeze-and-verify) for extraction and the manifest. The manifest writer refuses to overwrite an existing receipt.

On macOS and Linux the isolated folders used the same frozen `dist/`, with the previous local build available separately. The release checks and the following browser suites passed. The Library harness and beta feedback test were also run separately after the other suites.

```sh
export MODIFF_TEST_DIST=1
for suite in gpu-browser start shortcuts studio integration model-storage-browser browser beta-feedback beta library-browser
do
  node "tests/$suite.mjs" || exit 1
done
node tests/beta-rollback.mjs ../browser03-followup/dist
node tests/beta-https.mjs dist output/beta-0.4.0-beta.1/manifest.json
node scripts/release.mjs --check output/beta-0.4.0-beta.1/manifest.json
```

The following live tests use dedicated profiles and local fixtures. They can download several gigabytes. Run one job at a time on each machine. The two vision commands also received `--strict-ocr` on Windows and Strix.

```sh
# All three machines
node tests/tools-live.mjs --live --generated --speech
node tests/vision-live.mjs --live --generated
node tests/vision-live.mjs --live --generated --cached

# Windows and Mac only
node tests/device-check.mjs --compute
node tests/live.mjs --live --studio --sizes
node tests/scale-ui.mjs --live

# Strix, passive capability check and Firefox CPU run
node tests/device-check.mjs
python3 tests/firefox-check.py --live
```

The [prior verification guide](VERIFICATION.md) describes the fixture-based tests. The AMD cloud instance was unavailable. Safari, mobile hardware and GPU inference on Linux have no passing evidence here. No performance or stability claims extend to other configurations.
