# MoDiff Web 0.4.0-beta.13

[Open Studio](https://modiff.sourav-das.in/app/) · [Try on Hugging Face Spaces](https://huggingface.co/spaces/sourav-das/MoDiff) · [Full-screen Space](https://sourav-das-modiff.static.hf.space/)

Choose from 56 workflow starters. Five run in the public edition. Netlify and Hugging Face Spaces serve the same application build with [host-specific packaging](scripts/public-package.mjs). The local evaluation edition also supports two research-only editing workflows. Playground offers nine standalone tools, including some of the same models.

No MoDiff account is required. The browser downloads models after you confirm and runs them on your device. The public catalog works without a Hugging Face token. See [optional model access](HUGGING-FACE-ACCESS.md) if a repository becomes gated. Stick with one site and browser profile to reuse downloaded models and drafts.

Start with the [development checks](DEVELOPMENT.md), [starter coverage table](STUDIO-COVERAGE.md) and [packaged build results](INVITE.md). GPU tools are experimental. The two Qwen editing starters are restricted to private, non-commercial research or evaluation. Desktop MoDiff runs complete graphs.

## Run the public edition locally

Use Git, Node 24, npm and a current desktop browser. The first build fetches pinned public source, npm dependencies and gallery images.

```sh
npm ci --ignore-scripts
npm run build:invite
npm run preview -- --port 4750 --strictPort
```

Open [local Studio](http://127.0.0.1:4750/app/). No sign-in is required. The build name `invite` selects the same five workflows as the public sites. In package.json, `private: true` prevents accidental publication to npm.

## Develop locally

```sh
npm run dev -- --port 5173 --strictPort
```

[Development Studio](http://127.0.0.1:5173/app/) and `npm start` default to the seven-workflow evaluation edition. See [development checks](DEVELOPMENT.md) for the five-workflow dev server. For a release, run `npm run verify:invite`. That command preserves an audited copy in `output/releases/invite-<build hash>`. Build editions sequentially. Each build replaces `dist` and the generated Studio project. Always check the edition and digest before packaging.

[Studio](http://127.0.0.1:4750/) opens first. Other entry points include [Playground](http://127.0.0.1:4750/playground/), [Models](http://127.0.0.1:4750/models/), [Library](http://127.0.0.1:4750/library/), [Examples](http://127.0.0.1:4750/examples/) and [desktop setup](http://127.0.0.1:4750/get-started/). Use `npm run dev` during development. Use loopback or HTTPS to enable browser security features. Opening index.html directly will fail.

## Start with what you have

Open **Quick start** at the bottom of Studio or in the About dialog. The editor stays open underneath it. Choose an example to explore without a download, try a CPU depth map on the selected image or start a generation on a supported GPU. A separate confirmation shows the model and size before inference. To move a draft to desktop, open **Export draft** in Studio.

Keep each draft in one browser tab. Another tab can overwrite your edits. Open **About this beta → Beta feedback** to review, copy or save a report. The form includes the version and what you enter. Closing it discards the draft. Review the draft before sharing it.

## Choose a model and run in Studio

1. Start in **Studio → New**. Enable **Runs in browser**. For a small first download, try **Depth estimation** on the CPU. **Image to text** also uses the CPU. Image generation, video, music and both image edits require hardware WebGPU.
2. Open **Model Setup → Choose model**. **Browser compatible** lists the pinned model for this task. **Downloaded** checks this site and browser profile. A desktop installation or another browser has a separate cache.
3. Select the model and fill in the controls on the canvas. For depth or captioning, choose a PNG in Media Input. For captioning, ask a question about the image. For two-image editing, choose both PNGs together and check their order. See [inputs and presets for every task](STUDIO-COVERAGE.md#seven-integrated-starters).
4. Select **Run** or press Ctrl/⌘ + Enter. Check the inputs, settings and download size. Both Qwen edits require explicit acceptance of the research license. Only **Run on device** starts inference. **Stop** keeps the draft. Download the PNG, TXT, MP4 or WAV before reloading.
5. **Save** stores the draft and the browser choice stays on this device. After restarting, use **Open saved workflow → My workflows**. Pick any source PNGs again. Choose a desktop model after importing a draft on desktop.

Browser runs require a recognized starter with its supported wiring and settings. The remaining 51 invite or 49 owner starters are editable for desktop execution. If you have an earlier beta open, save your draft and refresh. Older **Image to text** drafts with no Media Input keep their original structure. Start a new **Image to text** workflow and copy your question across to use a browser PNG. See the [Studio control audit](STUDIO-CONTROLS.md).

For a faster video draft, enable **Fast video preview** in the Run dialog. Reusing similar steps can change motion and detail. The setting applies to one run, and the model download size stays the same.

## Where downloaded models appear

**Choose model → Downloaded** filters by the current task. For example, **Text to image** looks for Bonsai Image 2-bit. A cached video model will appear under **Text to video**. Open **Models** to check all browser downloads and partial transfers.

Browser storage is scoped to the current site and browser profile. Netlify, Spaces and localhost have separate caches. Browsers may further partition storage when the Space is embedded. The site cannot automatically read a desktop Hugging Face cache. An identical model name also does not guarantee identical files.

| Public starter | Files used in the browser |
| --- | --- |
| Text to image | [Bonsai Image 2-bit](src/generation/protocol.ts) and its packed components |
| Text to video | [Wan 2.1](src/media/protocol.ts) with an FP16 transformer, a quantized GGUF text encoder and the shared Wan decoder |
| Text to audio | [ACE-Step 1.5 XL Turbo](src/media/protocol.ts) uses the same weight files as the matching desktop revision |
| Depth estimation and image to text | [Quantized ONNX files](src/assist/models.json) for Depth Anything and SmolVLM |

## Use Generate independently of Run

1. Choose **Text to image**. Fill in **Prompt** on the Encode Inputs node. A graph can be edited without installing its models.
2. Select the node and click **Prompt** on its floating toolbar, or open **Generate → Use Studio prompt**. Choose a source if there is more than one, review the text and select **Use prompt**. This copies a populated, unconnected positive prompt, up to 1,200 characters. Graph model, negative prompt, seed and other parameters stay in the editor.
3. Set the browser seed and **Output size**. Choose Fast (512), Balanced (768) or Quality (1024, default). Choose **Generate image**, review the download and select **Load & generate**. All sizes use the same weights. The first run can take several minutes. Repeat while the model is loaded for a shorter wait. **Stop**, **Free GPU** and **Remove cached model** have separate effects. The last successful image stays available.
4. Expand the result, save it to Library or download a PNG. **Send to canvas** opens a new Load Image → Resize → Preview Image tab when there are no editable image inputs. If there are inputs, choose an existing one or open a new workflow. Replacing a source supports native Undo. An intervening workflow edit cancels a stale selection.
5. For an image-first flow, start in Playground with **Open PNG** or a gallery example, then choose **Use in Studio**. Gallery prompts are suggestions. Their pictures came from other models.
6. Select a Media Input. **Insert** offers the current browser image for an empty input. **Tools** copies a single PNG from this session into the browser panel. For example, remove the background, compare **Cutout** and **Mask**, then choose **Use image** and send it to a target you review. Applying a tool never silently rewrites the original workflow.

**Generate** runs independently on a copied prompt. Use **Run** to review inputs from a supported starter. Full model-dependent templates, resource planning, Auto/Expert execution, server files and Python extensions belong to the [installed application](https://github.com/sdevil7th/MoDiff/tree/fix-ui-ux-issues#install-and-run).

## Device requirements

Models lists download sizes and requirements. Initial use of each model requires confirmation. CPU tools share about 15 MB of WebAssembly. GPU tools also fetch kernels. Actual availability depends on memory, browser and driver support.

| Tool | Pinned integration | Approximate model download |
| --- | --- | ---: |
| Generate image | Diffusers.js on WebGPU · Bonsai Image 2-bit · 512, 768 or 1,024 px square, four steps | 3.9 GB |
| Studio video | Diffusers.js on WebGPU · Wan 2.1 T2V 1.3B · silent 512 × 288 MP4, 17 frames at 16 fps | 6.4 GB |
| Studio music | Diffusers.js on WebGPU · ACE-Step 1.5 XL Turbo · five seconds of stereo WAV | 11.1 GB |
| Studio image edits, owner only | Diffusers.js on WebGPU · Qwen-Image 2.1 Turbo · 512 × 512 PNG, private research evaluation only | 9.2 GB shared |
| Upscale image 2× | Diffusers.js on WebGPU · Kandinsky ImageSR 2.0 Q8 | 4.4 GB |
| Describe image | Transformers.js on CPU · SmolVLM 256M Instruct | 263 MB |
| Predict depth | Transformers.js on CPU · Depth Anything V2 Small | 27 MB |
| Improve prompt | Transformers.js on CPU · SmolLM2 135M Instruct | 139 MB |
| Transcribe audio | Transformers.js on CPU · Whisper Tiny | 44 MB |
| Remove background and export a mask | Transformers.js on CPU · Open Remove Background | 44 MB |
| Detect objects | Transformers.js on CPU · YOLOS Tiny | 10 MB |
| Read text | Transformers.js on CPU · TrOCR Small Handwritten | 68 MB |

Created using [Bonsai Image by Prism ML](https://huggingface.co/prism-ml/bonsai-image-ternary-4B-mlx-2bit/blob/2c24c81b934a658ba5590cf39088ba929985b4a8/NOTICE.md). See the [generation specification](src/generation/protocol.ts), [media specification](src/media/protocol.ts), [upscaling notes](src/upscale/README.md) and [CPU tool notes](src/assist/README.md) for pinned revisions, file policies and limits.

Use a browser with hardware WebGPU support and keep its default graphics protections. If the browser cannot provide a suitable adapter, choose **Browse CPU tools** in Playground. Your prompt stays in the tab. Studio, Library and image editing also remain available.

The preview declines software fallback. After two graphics resets on [Strix Halo](STRIX-HALO.md), it also pauses GPU tools on Linux Chromium 149 with AMD RDNA 3 and on desktop Linux Chromium 159 with a compatibility-only adapter reporting AMD or no vendor. These checks cannot identify every affected device. Avoid experimental GPU overrides.

**Models → Check device** tests a small calculation in a worker without fetching model weights. Large models can still exceed available memory. Video also requires H.264 encoding through WebCodecs. If the device is lost, close other GPU applications and recheck when ready. Jobs never retry on their own. See [GPU checks](src/generation/README.md).

**Models** also reports browser storage, cached CPU files and GPU component coverage. Some models read only selected ranges of weights. A cached component can still need more data. A partial download can be removed independently. Confirm the removal for the chosen model. The Library, workflow drafts and other tools stay in place.

Upscaling takes a 64–1,024 pixel image per side and can change details. Resize a large input first. Depth is relative. Audio clips are limited to 30 seconds and 10 MiB. Crop to one line of English handwriting for text recognition. Check edges in cutouts, object labels and transcriptions before keeping them. Text only changes your prompt when you choose **Apply to prompt**.

## Keep and transfer results

- **Edit image** in Playground crops, rotates, flips or resizes without a model. Browsers with canvas filters also offer brightness, contrast and grayscale. Apply makes a new copy. Cancel leaves the source untouched.
- Recent results hold up to eight items in memory. **Save to Library** keeps a PNG, its prompt and available seed in this browser profile. Search, edit the prompt for reuse, download or delete a saved copy. **Auto-save new results** is optional. Site data can be evicted or cleared. Download important work.
- Studio saves workflow documents locally. Media Input previews use memory and expire on reload. Save each source PNG separately. The browser editor accepts up to 16 PNG imports per page, 16 MiB and 16 megapixels each.
- For two-image editing, note the picture order and choose **Clear references** before exporting a desktop share. Relink the PNGs in the same order on desktop.
- Use **Export draft → Download workflow** to create a native JSON share package. To carry the draft inside a cover image, review its prompts, node settings and file references, then check **Include workflow details in this PNG** before choosing **PNG with draft**. Download PNG adds no draft. An imported file may already contain metadata.
- On desktop, use **Workflows → Import workflow file** for JSON or **Gallery → Import workflow package** for the draft PNG. Relink the source files on Media Input and inspect the graph before **Run**. The cover is independent of the workflow's inputs.

## Implementation and trust

The [Studio build](scripts/studio/README.md) compiles a checked-out client revision with a website authoring interface. The build uses the paired desktop catalog and package format. The browser never probes a desktop server. Studio shares image generation, depth and captioning with Playground. It also provides dedicated video, music and image edit controls. Website inference uses `@huggingface/diffusers` 0.0.1-preview.1 and `@huggingface/transformers` 4.3.2 in dedicated workers. Model downloads contact Hugging Face and its delivery network. Images, audio and prompts stay in the browser. This site has no analytics or hosted inference.

`scripts/gallery.mjs` checks eight approved [public examples](https://huggingface.co/datasets/sourav-das/modiff-template-gallery/tree/2665007be6e2f914d83b94655acf1ecf1f5cd792). Use `node scripts/gallery.mjs --verify-source` to check the upstream ledger. Build credits are in `/notices.txt`, `/studio/THIRD_PARTY_LICENSES.txt`, `/gallery/credits.txt` and `/studio/posters/credits.txt`.

## Test and release

`npm run verify` runs lint, unit and contract tests, the production build, the release audit, native starter checks and twelve browser suites. It requires Chrome. Set `PLAYWRIGHT_CHANNEL=msedge` to check Edge. Hardware, real model and desktop import tests are separate opt-ins. See the [beta plan](PLAN-BETA.md) and [verification procedure](VERIFICATION-BETA.md). The [0.3 results](VERIFICATION.md) describe an older build.

CI checks the development server, both production editions, model access and the two [public deployment packages](PUBLIC-HOSTING.md). The build name `invite` selects the five-workflow edition and excludes the restricted research integrations. Keep caches, test profiles, credentials, model files, logs and receipts private. Desktop releases remain independent.

## License

MoDiff Web's original source code is available under the [Apache License, Version 2.0](LICENSE). The embedded client, third-party code, models and example media retain their respective licenses and notices. The source license grants no additional rights to model weights or gallery assets.
