# Local prompt and image tools

This adapter runs [Hugging Face Transformers.js](https://github.com/huggingface/transformers.js) version 4.3.2, as described in the [browser API documentation](https://huggingface.co/docs/transformers.js/en/index). The website locks the npm tarball and pins the ONNX Runtime Web version required by that release to 1.31.0-dev.20260914-8d85527a0. Vite bundles its WASM entry point, module and SIMD binary from the same origin. The build checks the binary SHA-256. The worker needs the CSP directive `script-src 'self' 'wasm-unsafe-eval'`.

## Integration

Call `runAssist` only after the user chooses a task and accepts the model download. The caller coordinates with other website tools to keep one job active. Text results are draft suggestions for review. A depth result is a grayscale PNG preview with dark near objects and light distant objects. It describes relative depth and has no physical units.

| Task | Reviewed model | Initial model files | Input |
| --- | --- | ---: | --- |
| depth | [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) | 27.26 MB | PNG, JPEG or WebP |
| caption | [SmolVLM 256M Instruct](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct) | 263.44 MB | Picture with optional prompt |
| suggest | [SmolLM2 135M Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) | 139.26 MB | Text up to 1,200 characters |
| transcribe | [Whisper Tiny](https://huggingface.co/Xenova/whisper-tiny) | 43.62 MB | Local file up to 10 MiB and 30 seconds |
| segment | [Open Remove Background](https://huggingface.co/onnx-community/ormbg-ONNX/tree/034e2d884afbab897e10e78fc5bb566b29533fd6) | 44.32 MB | One image, best with a distinct foreground |
| detect | [YOLOS Tiny](https://huggingface.co/Xenova/yolos-tiny/tree/4c9a10a995f309a4183e74e0f5e9963418e7462d) | 9.67 MB | One image with common objects |
| ocr | [TrOCR Small Handwritten](https://huggingface.co/Xenova/trocr-small-handwritten/tree/02bea33ca09a70e2e2d91140a7e6e1a729606a5b) | 68.11 MB | One closely cropped line of English handwriting |

The first run also needs the common WASM runtime of about 14.3 MB after decompression. Images must fit 16 MiB and 16 megapixels with aspect ratio between 1:4 and 4:1. OCR allows wider lines up to 16:1. Analysis and PNG results use at most 1,024 pixels on the long side. The audio decoder uses a 16 kHz mono buffer. These tools request no microphone or camera access. The browser sends model requests to Hugging Face and its delivery hosts. The input files and prompts stay in the browser.

The three vision tools use the built-in [Transformers.js pipelines](https://huggingface.co/docs/transformers.js/api/pipelines). All three take a local image blob.

- `segment` performs foreground segmentation once and returns a transparent cutout in `image` and grayscale PNG in `mask`. Each mask value is the final alpha, including any prior transparency. White is opaque and black is transparent. Some soft edges and background detail can remain. Inspect both results before saving.
- `detect` returns a PNG in `image` with at most twenty boxes from the detector at a 0.5 confidence threshold. Its `text` field lists unique labels in descending confidence order. If none are detected, labels are empty. The model has a fixed vocabulary. For example, it classified the gallery fox as a dog. Review suggestions before using them.
- `ocr` returns editable `text` limited to 64 generated tokens. Crop around one short line. This checkpoint was trained on handwriting and may infer incorrect letters or words. A dense page requires a separate layout detection stage.

[`models.json`](./models.json) identifies each model's immutable revision, allowed files, SHA-256 values and license. Requests for missing optional files return a local 404. Cached bytes are verified again before inference. The Cache API may evict files under storage pressure. Each job starts a new worker using one CPU thread and q8 ONNX weights. Success, failure, `AbortSignal` cancellation and `disposeAssist()` all terminate the worker. `clearAssistCache(task)` deletes the chosen task's model files. No workflow can install a model or select a different repository through this API.

## Interrupted downloads

On Netlify and Hugging Face Spaces the first CPU tool run after confirmation reads a small static manifest and fetches the ONNX WebAssembly runtime in 256 KiB parts of a gzip stream. Once the first part passes verification, the worker requests up to four parts at a time. Every attempt has a 40-second deadline. The worker retries a temporary failure up to twice for the affected part and cancels outstanding requests on a permanent failure. Stop or reload discards incomplete runtime downloads. Local development and Vite preview continue to use the bundled WASM URL directly.

The worker checks each downloaded part and independently verifies the decompressed binary against the reviewed size and SHA-256 before use. Only then can it store the compressed bytes in the site’s `modiff-runtime-v1` cache. Each new worker rechecks the size and SHA-256 of the decompressed runtime before execution. Compressed reads are limited to 32 parts and decoded reads to 14,264,838 bytes. A corrupt, missing or inaccessible cache entry triggers a fresh verified download. A storage failure does not prevent use of verified bytes in memory. The seven CPU tools share the runtime within a browser storage partition. Removing a model leaves this shared cache intact. The runtime entry contains no inputs, model files, credentials or signed URLs.

Each ONNX transfer starts as a normal request for a pinned file. The worker saves completed 4 MiB parts in the same task cache under the pinned URL with a local `?modiff-part=<byte offset>` suffix. These records cannot satisfy the full-file inventory. A retry checks each part's size and SHA-256, then requests the suffix after the contiguous prefix from the original pinned URL. Bytes received after the last committed part may transfer again. If the server ignores Range and responds with 200, that file restarts in full. A 416 drops the unusable prefix for the next attempt. The worker always verifies the assembled file against the reviewed whole-file digest before use. Completed files keep their original cache keys.

Connection failures and temporary server errors receive up to two automatic retries per file. Stop terminates the worker and leaves committed parts available. Resume in the same browser profile and on the same site. Cache writes can fail under storage pressure. The worker reports this separately and can still run a verified file from memory. Incomplete small JSON files restart on retry. Removing the task model clears staged parts and completed files together.

## Reproduction

Run these commands from the website root. The unit tests require no downloads. Live tests require Chrome, a free loopback port 4804 and permission to download the specified model files.

```powershell
node --test tests/assist.test.mjs tests/assist-recovery.test.mjs tests/wasm-runtime.test.mjs
node tests/wasm-runtime-browser.mjs
node tests/assist-live.mjs --live
node tests/assist-live.mjs --live --cached
```

The offline runtime test uses Chrome, the actual worker bundle and a fixed 100 ms delay per runtime request. The serial measurement includes only sequential retrieval of the same manifest and pieces. First, cached and repair measurements include worker startup through the simulated model boundary. The repair run replaces a damaged cache entry and retries a dropped part. These measurements exclude model transfer and inference.

The default sample is the gallery fox. Use `--generated` after the Bonsai live test to read its seed 821 output. For speech, create a short synthetic audio file and include `--speech` on both runs.

```powershell
New-Item -ItemType Directory -Force -Path output/assist | Out-Null
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$speaker.SetOutputToWaveFile((Join-Path (Get-Location) 'output/assist/voice.wav'))
$speaker.Speak('A small red sailboat floats on a calm lake.')
$speaker.Dispose()
node tests/assist-live.mjs --live --generated --speech
node tests/assist-live.mjs --live --generated --speech --cached
```

On 16 December 2026 the four-task sandboxed Chrome test returned a 1,024 × 1,024 depth PNG and three text results. The cached run blocked external HTTPS and recorded 4.052 s for depth, 8.192 s for captioning, 4.429 s for text and 2.649 s for speech. These are individual wall times including worker startup and model verification. Earlier uncached measurements used a longer caption prompt. The caption recognized the red sailboat and snow-covered mountains. Whisper heard “comic” in place of “calm.” Review generated text before use. The harness covers the isolated browser API. Separate website tests exercise its UI.

### Vision tests

Run `node tests/assist-live.mjs --live --vision` to test the three new pipelines in a sandboxed Chrome profile on port 4837 with the gallery fox and a synthetic line of text. Repeat with `--cached` to block external HTTPS. Add `--generated` to use a local image from `node tests/live.mjs --live`. This exercise checks the label on the sailboat fixture and compares every grayscale channel with the corresponding alpha in the cutout. The first three downloads total approximately 122 MB of model files.

After building the website, the production UI test uses port 4823 and the same test profile as `tests/tools-live.mjs`. Run one at a time.

```powershell
node tests/vision-live.mjs --live --generated
node tests/vision-live.mjs --live --generated --cached
```

On first use, the UI test creates `output/v03/vision/text.png` from a browser canvas if it is absent. Reuse the same test fixture when comparing machines because the default cursive font differs by operating system. Chrome 159 read “A blue lake” on Windows and “A bluelake.” on Mac. The test records exact agreement for the known fixture. Use `--strict-ocr` to require exact spacing and punctuation. The default check also tests correction before Apply. This synthetic sample does not establish real handwriting accuracy. The detector labeled the generated sailboat correctly, and the mask retained parts of the mountains.

Dedicated browser profiles, weights and evidence under `output/assist/`, `output/tools-live/`, `output/v03/vision/` and `output/vision-live/` stay outside version control.
