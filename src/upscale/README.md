# Image upscaling with WebGPU

The website offers an opt-in [Kandinsky ImageSR 2.0](https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0-GGUF/tree/a7404c7cee2ea0d3dc216dd181102543dc906f5c) adapter using [Hugging Face Diffusers.js](https://github.com/huggingface/diffusers.js) version 0.0.1-preview.1. It operates on one local image in a short-lived browser worker. The website coordinates the worker with the generator. Ask the user to accept the first download and release any active generator before calling `runUpscale`.

ImageSR may change objects, faces, lettering and fine details. Compare the result to the source and keep the original. The `creativity` parameter accepts integers from 0 to 8, with 4 as the default. The adapter accepts a PNG, JPEG or WebP file up to 16 MiB. Each input edge must be between 64 and 1,024 pixels. Each output edge is limited to 2,048 pixels. The library supports 1×, 2× and 4×. The hardware exercise below covered 2× on a small image. Larger sizes need additional memory and time.

## Source and storage

`KandinskyImageSRModularPipeline` loads the [base configuration and VAE](https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0-Diffusers/tree/0e5c9b4aeab2e9aa5eb2224f4b910187a70f942d) from a pinned revision. The adapter inserts the quantized transformer with the library's `from_single_file` and `update_components` methods. This keeps both repositories pinned. The pipeline uses bfloat16 compute and model CPU offload. [MIT license, copyright 2026 gen-ai-team](https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0-GGUF/blob/a7404c7cee2ea0d3dc216dd181102543dc906f5c/LICENSE).

| Resource | Bytes | Hub SHA-256 |
| --- | ---: | --- |
| Kandinsky-ImageSR-2.0-x1-Q8_0.gguf | 4,243,504,000 | `4e56a9da4e37f0114283d2a62bdcf240a7047a3e2252d9fd73568b8f4aff5ac7` |
| vae/diffusion_pytorch_model.safetensors | 167,666,902 | `f5b59a26851551b67ae1fe58d32e76486e1e812def4696a4bea97f16604d40a3` |
| Four JSON files | 3,108 | See [the pinned source list](./protocol.ts) |

The total is 4,411,174,010 bytes before shared WebGPU kernels and network overhead. These digests come from Hub metadata. Diffusers.js streams byte ranges and stores chunks in IndexedDB. This adapter pins revisions and request paths without recomputing a whole-file digest. The worker permits only GET and HEAD requests for the named model resources, versioned Hugging Face WebGPU kernels and their observed delivery redirects. Inputs stay in the browser.

The worker disposes the pipeline when a job finishes and the owner terminates the worker on success, failure or cancellation. `clearUpscaleCache()` removes these two model files and configuration records while preserving unrelated weights, shared GPU kernels and other website data. The storage keys are specific to the pinned library version. Verify them on any upgrade.

## Verification

```powershell
node --test tests/upscale.test.mjs
node tests/upscale-cache.mjs
```

These checks exercise validation, download boundaries, cancellation, retries after failure and scoped cache cleanup. The second command opens a temporary Chrome context on loopback port 4807 with GPU disabled and synthetic cache entries. Neither command downloads a model.

```powershell
nvidia-smi --query-gpu=memory.free,utilization.gpu,power.draw --format=csv
node tests/upscale-live.mjs --live
```

Run the last command only on an idle hardware WebGPU device with space for the model and time for a large download. It uses sandboxed Chrome on loopback port 4806, a separate profile and a 15-minute timeout. Add `--generated` after a Bonsai live run to use its generated sailboat instead of the gallery fox. The test resizes its fixture to 256 × 256 before inference. The adapter receives those pixels unchanged.

On 16 December 2026 `node tests/upscale-live.mjs --live --generated` returned a 512 × 512 PNG in 710.476 seconds including model download on a GeForce RTX 4080. The dimensions and pixel variation checks passed and the image was visually inspected. The red sailboat, lake and mountains were recognizable in the output. The harness reported no errors. The worker and Chrome test profile closed, with 14,397 MiB of GPU memory free afterward. The PNG SHA-256 was `37ee504926ed051c57f6befbabba45aafb24d059c17f81ec4d1bb8310391a9af`. This single run measures the isolated browser API with an empty model cache. It does not establish warm inference speed or general hardware compatibility.

The later restriction to the WebGPU kernel namespace matched all 80 kernel URLs from the live profile. Cache cleanup and worker lifecycle refinements were checked separately with the tests above. The test report, profile and images stay out of version control under `output/upscale/`.
