# Browser GPU checks and image generation

`checkDevice()` requests a high-performance adapter once. It requires a
secure context and rejects missing or software adapters. It also rejects
Linux Chromium 149 on AMD RDNA 3 and desktop Linux Chromium 159 where the
adapter lacks `core-features-and-limits` and reports AMD or no vendor.
The latter matches the compatibility-only adapter from the second Strix
Halo reset. The normal browser returned no adapter. The app never asks
for compatibility mode. Absence of `shader-f16` alone does not block a core
adapter. The page-load check runs no shader and requests no model.

An explicit recheck starts `probe.worker.ts` without any model packages.
The generation and upscale workers repeat the check before preparing a cold
model. The disposable device requests the six compute limits used by
`@huggingface/kernels@0.0.1-preview.5` and uses `shader-f16` when available.
The shader computes four values and we verify the 16 bytes returned. A
timeout, device loss or incorrect value blocks the run. On success the
device is destroyed before the pinned pipeline checks model availability.
Passing a small shader cannot guarantee memory capacity or driver stability
for the full workload. Recheck the adapter request and limits on upgrades.

`generate` accepts a square `size` of 512, 768 or 1024 pixels. Omitting it
retains the original 1024 default. Every size uses the same pinned model and
four steps. Both the pipeline result and the decoded PNG must agree with the
request. A warm generation worker can reuse the model across sizes.

After a restart, [cache.ts](cache.ts) checks the pinned tensor ranges.
Diffusers.js can request a complete batch again when a concurrent IndexedDB
Blob read fails. The [range reader](range-response.ts) serves that batch
through the existing fetch hook only for a bounded, fully covered range
from a known weight file. It waits for the read transaction to close,
materializes one batch at a time and retries a failed Blob read once.
An incomplete or unreadable batch uses the normal approved download path.
Cancellation stops the request. Header checks still require the network.
Run `node --test tests/range-response.test.mjs` for local checks and use
the [Studio restart test](../../STUDIO-BETA.md) to measure actual transfers.

## Interrupted transfers

The image, video and music fetch hooks use [download.ts](download.ts).
If a bounded 206 response breaks, the live worker can request the unread
suffix from the original pinned file. It retains the exact end offset,
validates visible range and length headers, checks the stream length and
keeps the first response's URL identity for Diffusers.js. The CDN may
hide range headers from browser scripts. The client cannot independently
authenticate individual GPU ranges against a published digest.

There are at most two extra attempts per fetch for network errors,
short reads and selected temporary server errors. Cancellation stops
backoff and pending reads. A rate limit asks the user to retry later.
An ignored or invalid range stops that transfer. Errors shown to the user
omit signed addresses. An interrupted transfer alone does not disable
the GPU.

After a worker stops, only completed tensor ranges committed to IndexedDB
survive. In-flight bytes may transfer again. In the same browser profile
and on the same origin, use **Resume and run** in Studio. Header requests
and any missing data still need a connection. The CPU tools use separate
[ONNX checkpoints](../assist/README.md). See the
[development checks](../../DEVELOPMENT.md#interrupted-download-tests)
for browser, network and model tests.

## Media downloads and fast preview

The video and music workers start at most two additional decoder range
requests at a time during denoising on an empty model cache. Decoder
boundaries were measured for the exact pinned preview.1 loader and snapshots.
Recheck the observed byte spans on an upgrade. Disjoint tensors, probes
and gaps stay with the library. Responses are consumed once, only by an
identical range on the approved file. The temporary maximum is 293.2 MB
for video and 168.9 MB for music. No draft stores a URL or an access token.
Only ordinary pipeline reads contribute to the durable download receipt.

The optional **Fast video preview** on the Run dialog uses
`FirstBlockCacheConfig({ threshold: 0.1 })` for one worker. It reuses
similar residuals within the same prompt branch and can change details.
It never edits a workflow or changes the duration, precision, prompt,
guidance, seed or number of steps. Compare the same saved draft twice
with `node tests/media-live.mjs --live --task=wan --cached` and then add
`--fast-preview` after completing the cold run on this build. Preserve
the independent `cached` and `fast-cached` receipts and inspect both videos.

## Device loss and testing

A reported device loss terminates the affected worker and pauses generation
and upscaling in the current session. Local editing, CPU tools, existing
images and drafts remain available. A successful explicit recheck restores
GPU controls without resubmitting the previous job.

Run `node --test tests/generation.test.mjs tests/upscale.test.mjs` to test
the worker contracts and simulated device responses. After `npm run build`,
`node tests/gpu-browser.mjs` checks the UI against simulated worker replies,
including loss during both generation and upscaling. It also injects a
missing or compatibility-only adapter into the page and the probe worker.
It checks that the GPU actions remain unavailable, a CPU tool can open
without a download and the draft survives navigation. These simulations
are independent of live GPU and model qualification.

After a production build, `node tests/device-check.mjs` reads the actual
Models page in a fresh sandboxed Chrome session. Use `--compute` to run
three small worker checks and stop at the first failure. Requests outside
the local site are blocked. If these pass, the separate opt-in test
`node tests/live.mjs --live --studio --sizes` loads the model, checks each
resolution and verifies the Studio PNG and saved metadata. See the
[Strix Halo notes](../../STRIX-HALO.md) for the hardware checks.
