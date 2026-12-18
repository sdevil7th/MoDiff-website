# Studio starter coverage in MoDiff Web

The [invite edition](INVITE.md) includes the first five browser tasks below. The last two are owner-only. All 56 starters still open in both editions. The following table describes the seven-workflow owner catalog.

Studio can open **56 starters**. This build connects **seven** to browser tools. Two use CPU inference and five require hardware WebGPU. The other **49** remain editable for desktop execution. The two Qwen editing tasks share one model and are restricted to private research evaluation.

These counts describe the implementation. A starter can appear in **Runs in browser** and still be blocked on a particular machine. Check the [release test record](STUDIO-BETA8.md) for actual model output and device coverage.

## What a browser run means

The original two paths handled text to image and depth. A starter defines a graph of connected steps. Browser support requires a model that consumes the relevant inputs, a way to read the controls and wires safely, and a way to deliver the promised result. Image captioning added a text result. The four new paths add a short clip, a music excerpt and two forms of image editing.

The [starter reader](scripts/studio/websiteRun.ts) verifies the native stages, settings and typed connections against the [pinned catalog](scripts/studio/snapshot.json). The [Studio review](src/StudioRun.tsx) checks the draft again when the user confirms. It sends the reviewed inputs to a local worker. Desktop model identities stay in the original workflow. Custom wiring, desktop-only options and unsupported graphs require desktop execution.

- [Transformers.js](https://huggingface.co/docs/transformers.js/en/index) fits captioning and depth estimation here. MoDiff uses quantized ONNX models on the CPU through WebAssembly. Playground also supports transcription, prompt improvement, background removal, object detection and handwriting recognition. Those five tools have no corresponding starter in this catalog.
- [Diffusers.js](https://huggingface.co/blog/diffusersjs) supplies the image, video and music pipelines on WebGPU. A model that edits a picture from instructions cannot automatically preserve a mask, follow a ControlNet or honor a denoising strength. Upscaling is a separate tool. Adding another text-to-image model would expand model choice while leaving the starter count unchanged.

The [package manifest](package.json) and [lockfile](package-lock.json) pin `@huggingface/diffusers` to `0.0.1-preview.1`, `@huggingface/kernels` to `0.0.1-preview.5`, `@huggingface/transformers` to `4.3.2` and `onnxruntime-web` to `1.31.0-dev.20260914-8d85527a0`. Exact model revisions and companion files are in the [image specification](src/generation/protocol.ts), [CPU manifest](src/assist/models.json) and [media specification](src/media/protocol.ts).

## Seven integrated starters

Choose **Studio → New → Runs in browser**, then **Choose model → Browser compatible** or **Downloaded**. Review inputs and size under **Run** before selecting **Run on device**. Download the result before reloading the page. Model sizes are estimates for planning. They exclude shared runtimes and GPU kernels and do not predict peak memory.

| Starter ID | Desktop starter class | Browser library, model and estimated download | Inputs and output |
| --- | --- | --- | --- |
| `text_to_image` | `QwenImageModularPipeline` | Diffusers.js · Bonsai Image 2-bit · 3.9 GB | Prompt and seed. Four steps. Square PNG at 512, 768 or 1,024 px. |
| `depth_estimation` | `AutoModelForDepthEstimation` | Transformers.js · Depth Anything V2 Small · 27 MB | One PNG. Relative depth preview with darker near surfaces. No metric distances. |
| `image_to_text` | `AutoModelForImageTextToText` | Transformers.js · SmolVLM 256M Instruct · 263 MB | One PNG, a question or instruction and 1–256 new tokens. Text appears on the caption node and downloads as TXT. |
| `text_to_video` | `HeliosModularPipeline` | Diffusers.js · [Wan 2.1 T2V 1.3B](https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers) · 6.4 GB | Prompt, optional negative prompt and seed. Silent H.264 MP4 at 512 × 288, 17 frames, 16 fps (about 1.06 s). |
| `text_to_audio` | `MiniMaxMusic3ModularPipeline` | Diffusers.js · [ACE-Step 1.5 XL Turbo](https://huggingface.co/ACE-Music/acestep-v15-xl-turbo-diffusers) · 11.1 GB | Music prompt, optional lyrics and seed. Five seconds of stereo 48 kHz WAV. |
| `edit_image` | `QwenImageEditModularPipeline` | Diffusers.js · Qwen-Image 2.1 Turbo · 9.2 GB | One source PNG, edit instruction and seed. 512 × 512 PNG. Restricted to research evaluation. |
| `multi_image_reference_edit` | `QwenImageEditPlusModularPipeline` | Diffusers.js · same Qwen download | Two ordered PNGs, edit instruction and seed. 512 × 512 PNG. Same research restriction. |

### Limits of the four new GPU paths

- Wan uses 30 steps. Music and both editing tools use eight steps. The browser controls accept a prompt up to 1,200 characters and a whole seed from 0 through 4,294,967,295. Selection updates supported native fields in one undoable edit. The browser keeps the desktop model picker separate. [WebGPU checks](src/generation/README.md) require HTTPS or localhost and a suitable hardware adapter. A small compute check cannot predict whether all model components will fit.
- **Video** accepts a negative prompt up to 1,200 characters. The [worker](src/media/media.worker.ts) checks H.264 encoding through WebCodecs before downloading model weights. The short Wan preset applies only to the browser. Export preserves the desktop Helios dimensions and frame count.
- **Music** accepts up to 2,000 characters of lyrics. The five-second preset is for a short sample. It takes no source recording and has no facility for extending or replacing part of an existing track.
- **Both image edits** require explicit acceptance of the [Qwen Research License](https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo/blob/fc13ba1986fcb905854dc8de2f52eee395f49b5b/LICENSE). The [review screen](src/MediaReview.tsx) limits them to loopback development and the designated private beta origin for non-commercial research or evaluation. Keep these paths out of wider distribution until access and licensing are reviewed. Use PNGs up to 16 MiB each, 32–4,096 pixels per side, at most 16 million pixels and at most an 8-to-1 aspect ratio.
- **Reference editing** uses the two PNGs in order. Select both together, check Picture 1 and Picture 2 and use **Swap order** if needed. Use **Clear references** before exporting a desktop share. Reopen the source files after a reload and relink them on desktop. Temporary input bytes are separate from saved workflow settings.

[Model storage](src/media/cache.ts) belongs to one browser profile and origin. The media cache records the ranges read for a successful run. A changed prompt can require additional token rows. A cached run may still need network checks or extra model data.

## 49 starters that still require desktop execution

The last column identifies a capability missing from the current browser integration. It describes the selected versions and checkpoints. A future model or adapter could change the classification. Producing a similar-looking result with a different operation would leave important inputs or output contracts unused.

| Starter ID | Desktop starter class | Capability the browser path would need |
| --- | --- | --- |
| `image_to_image` | `QwenImageModularPipeline` | Needs source-image denoising with an explicit strength schedule. The integrated Qwen editor takes an instruction and references. |
| `inpaint` | `QwenImageModularPipeline` | Requires a mask and a rule for preserving the unmasked source pixels. |
| `outpaint` | `FluxFillPipeline` | Requires a larger canvas and fill mask, with the original region preserved. |
| `layer_decomposition` | `QwenImageLayeredModularPipeline` | Must produce separate layers with transparency. The editor returns one flattened PNG. |
| `unconditional_image` | `DDIMPipeline` | Uses an unconditional DDIM sampler. A blank text prompt still uses a text-conditioned model. |
| `control_image` | `QwenImageModularPipeline` | Requires a ControlNet and a separate conditioning image. |
| `control_edit_image` | `StableDiffusionXLModularPipeline` | Requires an SDXL edit with both a source image and a ControlNet input. |
| `control_inpaint` | `StableDiffusionXLModularPipeline` | Needs source, mask and spatial control through the SDXL inpainting path. |
| `controlnet_image2image` | `QwenImageModularPipeline` | Requires Qwen source denoising plus ControlNet conditioning. |
| `controlnet_inpainting` | `QwenImageModularPipeline` | Requires a Qwen mask path with ControlNet conditioning. |
| `controlnet_union_text2image` | `StableDiffusionXLModularPipeline` | Needs a Union network and an explicit control mode. |
| `controlnet_union_image2image` | `StableDiffusionXLModularPipeline` | Adds source denoising to the Union network and control mode. |
| `controlnet_union_inpainting` | `StableDiffusionXLModularPipeline` | Adds mask-aware denoising to the Union network and control mode. |
| `ip_adapter_text2image` | `StableDiffusionXLModularPipeline` | Needs a pinned IP-Adapter and image embeddings to guide generation. |
| `ip_adapter_image2image` | `StableDiffusionXLModularPipeline` | Needs IP-Adapter image guidance plus source-image denoising. |
| `ip_adapter_inpainting` | `StableDiffusionXLModularPipeline` | Needs IP-Adapter image guidance and a separate inpaint mask. |
| `ip_adapter_controlnet_text2image` | `StableDiffusionXLModularPipeline` | Requires both IP-Adapter embeddings and ControlNet conditioning. |
| `ip_adapter_controlnet_image2image` | `StableDiffusionXLModularPipeline` | Combines source denoising with IP-Adapter and ControlNet inputs. |
| `ip_adapter_controlnet_inpainting` | `StableDiffusionXLModularPipeline` | Combines a mask with IP-Adapter and ControlNet inputs. |
| `ip_adapter_controlnet_union_text2image` | `StableDiffusionXLModularPipeline` | Needs IP-Adapter embeddings plus a Union network and control mode. |
| `ip_adapter_controlnet_union_image2image` | `StableDiffusionXLModularPipeline` | Requires source denoising with IP-Adapter and Union mode selection. |
| `ip_adapter_controlnet_union_inpainting` | `StableDiffusionXLModularPipeline` | Requires mask-aware denoising with IP-Adapter and Union mode selection. |
| `audio_continuation` | `AceStepPipeline` | Requires a source recording and generation past its end. |
| `audio_repaint` | `AceStepPipeline` | Requires a source recording and a bounded interval to replace. |
| `audio_variation` | `AceStepPipeline` | Conditions the new track on an existing recording. |
| `image_to_video` | `HeliosModularPipeline` | Needs a starting image and image-conditioned motion. |
| `flf2v` | `WanImage2VideoModularPipeline` | Must condition on both the supplied first and last frames. |
| `video_to_video` | `HeliosModularPipeline` | Needs a decoded source clip and a video-conditioned denoising path. |
| `video_color_edit` | `WanVideoToVideoPipeline` | Requires source frames and temporally consistent recoloring. |
| `video_inpaint` | `WanVACEPipeline` | Needs a source video and a mask mapped through time. |
| `video_outpaint` | `WanVACEPipeline` | Needs temporal masks and consistent extension beyond the original frames. |
| `control_to_video` | `WanVACEPipeline` | Requires VACE video conditioning. |
| `control_video_to_video` | `AnimateDiffVideoToVideoControlNetPipeline` | Needs separate source and control videos and AnimateDiff ControlNet. |
| `character_animate` | `WanAnimate2ModularPipeline` | Needs a character image and motion from a driving video at its supplied frame rate. |
| `character_replace` | `WanAnimatePipeline` | Needs a character reference, mask, pose, face and background streams. |
| `reference_to_video` | `LTXConditionPipeline` | Uses image references to condition a video model. |
| `in_context_to_video` | `LTX2InContextPipeline` | Requires a reference video as context for generation. |
| `text_to_video_with_audio` | `LTX25FullPipeline` | Requires synchronized video and audio generation with a joined output. |
| `image_to_video_with_audio` | `LTX25FullPipeline` | Requires image-conditioned video with synchronized audio. |
| `video_to_video_with_audio` | `LTX25FullPipeline` | Requires input-video transformation and a synchronized soundtrack. |
| `condition_to_video_with_audio` | `LTX25ModularPipeline` | Requires explicit conditioning inputs and joint audio and video generation. |
| `first_last_frame_to_video_with_audio` | `MiniMaxH3ModularPipeline` | Requires both boundary frames and synchronized audio. |
| `in_context_to_video_with_audio` | `LTX25ModularPipeline` | Uses reference context and timing to condition both output streams. |
| `reference_to_video_with_audio` | `LTX25FullPipeline` | Requires reference-conditioned video and matching audio. |
| `text_to_3d` | `ShapEPipeline` | Needs a 3D generator and an export path for a 3D asset. |
| `image_to_3d` | `ShapEImg2ImgPipeline` | Needs an image-conditioned 3D generator and a 3D asset export path. |
| `action_forward_dynamics` | `Cosmos3OmniModularPipeline` | Predicts the evolution of an environment given actions. |
| `action_inverse_dynamics` | `Cosmos3OmniModularPipeline` | Infers actions from observations of a transition. |
| `action_policy` | `Cosmos3OmniModularPipeline` | Predicts actions from a goal and observations. |

## How to verify a coverage change

1. Run `npm run build` followed by `node tests/starters.mjs`. The [starter tests](tests/website-run.mjs) use the real authoring stores to check recognized graphs, rejected variants, edits and Undo. These checks do not download weights.
2. Check the user path through **Choose model → Run → Preview**. Use a fresh test profile, then restart it twice to try a saved workflow and a new draft with the same download. Verify the preview and the downloaded file and measure network requests separately.
3. For the four GPU paths, [live test cases](tests/media-live.mjs) and [output checks](tests/media-evidence.mjs) cover the expected media types. Keep unavailable-device checks, interrupted downloads, completed inference and human review of quality separate in the results. Use only approved research environments for Qwen.
