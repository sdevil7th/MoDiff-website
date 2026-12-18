# Local verification · 16 December 2026

## What was tested

The website served its own production files on loopback. Studio used the packaged MoDiff editor at `e24fabb9abdc4d865858c9772d10907180585821`. The workflow catalog and gallery origins are recorded in [the snapshot](scripts/studio/snapshot.json). No running desktop service is needed by the website.

The live machine ran Windows 11 Pro, Chrome 159.0.8154.59, Node 24.12.0, an NVIDIA GeForce RTX 4080 with 16 GB of VRAM and 32 GB of system memory. Chrome ran headless with its sandbox enabled. The GPU test used a separate browser profile on port 4751. Personal Chrome profiles were left alone.

## Build and authoring

| Command | Local result |
| --- | --- |
| `npm ci --ignore-scripts --offline --no-fund --no-audit` | Clean installation of the lockfile in a separate source copy using previously cached npm packages. |
| `node scripts/gallery.mjs --verify-source` | Verified the approved gallery records and hashes for eight source images. |
| `node scripts/studio/capture.mjs` | A fresh isolated archive reproduced all five uncompressed metadata digests. |
| `npm run build` | The standalone copy fetched the pinned Git revision and public images without a sibling checkout. Its eight local previews were sufficient to start Studio. The paired development machine provided 198 local previews. |
| `npm run verify` | ESLint, 12 Node tests, TypeScript, production build, static files, license checks and both Chrome suites passed. |
| `node tests/studio.mjs` | Three consecutive passes after fixing the early upload noted below. |

A narrow-screen test reproduced a timing issue where a file could arrive while Studio still had its canvas marked inert. The native editor now finishes arranging the new workflow before the website fills Media Input. Tests check the upload event and send another PNG into a second workflow tab.

The final `npm run verify` passed both in the website directory and in the standalone copy. A visual check after generation identified a stale missing-file warning and touching cards. Studio now refreshes its own validation for the new input and arranges only the fresh three-node guide. The Chrome test checks the error indicator and both gaps. After the layout fix, `node .cache/checkCanvas.mjs` replayed the same generated file against the local preview without another model download. The screenshot is `output/playwright/replay.png`. The left-to-right gaps were 112 pixels each at 1600 × 1040. The replay helper is local to the verification machine.

The production preview served HTTP 200 for `/`, `/app/`, `/playground/`, `/examples/`, `/get-started/` and `/studio/index.html`. Chrome opened the text-to-image starter on port 4750 with four nodes and no page errors.

Chrome covered missing WebGPU, keyboard controls, a denied clipboard, prompt drafts, seed validation, consent cancellation, image downloads, prompt transfer, the native launcher and node library, the four-node text-to-image starter, template browsing, local saving, and rejection of graph submission. No model workers, outbound requests or console errors appeared in the no-generation browser checks. Widths of 320, 390, 768, 1024 and 1440 pixels were exercised. Screenshots of the Playground, generation panel, launcher, canvas, narrow layout, generated output and imported image were reviewed. These were browser viewports on one machine.

## Actual GPU output

`node scripts/benchmark.mjs --live --keep` used the pinned Bonsai Image 2-bit checkpoint and Diffusers.js preview.1. The first attempt encountered a DNS failure. After adding bounded retries and handling signed redirects, a successful session produced these four-step 1024 × 1024 PNGs. A cancellation check also passed.

| Seed | Model state | Elapsed |
| --- | --- | ---: |
| 42 | First successful run including model transfer and setup | 441.59 s |
| 43 | Same worker with the pipeline already loaded | 11.75 s |

`node tests/live.mjs --live` exercised the built site through Chrome. It checked consent, generated an image, downloaded it, released GPU resources and opened the result on a native Media Input in a new three-node workflow. Two separate runs with seed 821 and cached files took 91.31 s and 32.05 s from confirmation to result. The PNGs were identical. The only external hosts observed during the run were `huggingface.co` and `us.aws.cdn.hf.co`.

| Evidence | Value |
| --- | --- |
| Size | 3,147,060 bytes · 1024 × 1024 |
| PNG SHA-256 | `6fe4126d09c6be740df64be1972d362c12c39e103f4e65bdf395d271c261298d` |
| Local evidence directory | `output/playwright/live/` |

The third run used `node tests/live.mjs --live --clear-test-model` and took 37.71 s. The SHA-256 digest of the Blob rendered on the Studio card matched the downloaded PNG. The removal action deleted the test profile's Bonsai storage from IndexedDB and Cache Storage. The local workflow keys were unchanged.

The figures describe individual observations. They do not establish a speed ratio against Python Diffusers. A fair comparison requires equivalent weights, precision and settings. The earlier DreamLite measurements used another pipeline.

## Installed MoDiff handoff

Two isolated desktop sessions opened the generated PNG using **Open guide → Your first workflow → Open example**. Both ran the existing Media Input → Resize → Preview workflow with 512 × 512 dimensions and zero model owners. The input hashes matched the browser download. Each receipt agreed with the downloaded 149,996-byte WebP preview, SHA-256 `627b452775b393c6819e88bc6ddb57c7aa67ac4158d653e562feb3d473390bf3`.

The extra harness used a disposable directory under `output/desktop/` and a Git archive of the exact packaged revision. From that directory the commands were `node run.mjs trial1`, `node check.mjs trial1`, `node run.mjs trial2` and `node check.mjs trial1 trial2`. Both servers stopped cleanly. Exact setup commands, screenshots and receipts are in `output/desktop/report.md` on the verification machine. These files and the image are excluded from Git.

## Scope before release

- Run the real GPU checks on additional hardware, including integrated graphics and Apple Silicon. Check phones, screen readers, zoom, unreliable connections and device loss before making broader support claims.
- A saved browser workflow retains its structure. PNG previews are session-local. Keep the PNG separately. The browser generator uses a reviewed positive prompt and its own seed and model. It does not run the edited graph.
- The local check used no public deployment, remote repository setup or DNS changes. GitHub Actions and Netlify configuration have not been run on hosted infrastructure. Review preview access, rights, origin policies and hosting limits before connecting a domain.
