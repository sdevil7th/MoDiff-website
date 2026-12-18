# Studio browser verification through beta.9

See the [starter-by-starter analysis](STUDIO-COVERAGE.md) and [control audit](STUDIO-CONTROLS.md). The website adapts a pinned copy of the MoDiff editor during its build. It keeps the desktop backend, client sources and desktop execution model unchanged.

## How to use Studio

1. Open [the private beta](https://modiff-web-beta.jovialkayak512.chatgpt.site/app/) as the owner. Save work in an older tab before refreshing it.
2. Choose **New → Runs in browser**. Open a starter. In **Model Setup → Choose model**, select **Browser compatible** for the first run or **Downloaded** to reuse the same site's model in this browser profile. Desktop files and other profiles have separate storage.
3. Configure the prompt, source PNGs and other visible controls. **Image to text** expects a wired Media Input. Reopen an older two-node caption draft for desktop editing or create a new starter for browser captioning. Reselect Wan on earlier eight-step video drafts.
4. Use **Run** to review the exact inputs and download estimate. **Run on device** starts the model. Qwen requires separate consent on every run and is strictly limited to private non-commercial research evaluation. Keep the site owner-only.
5. Download the result in review or on the canvas. Save the workflow separately. Reloading restores the choice and settings. Reattach temporary PNGs. A saved workflow never grants consent for another download or inference.

## Builds and proof levels

| Version | SHA-256 of the static tree | Purpose |
| --- | --- | --- |
| 0.4.0-beta.5 | `adf509f6317aa4d5ce375eaecf4a3213bde278651dc790f147a220af2b2991bc` | [Original two browser starters](STUDIO-BETA.md) |
| 0.4.0-beta.7 | `2ff52f4ac4c95f999a1e0df8878565f57c55712bf13c5b311bc01218e254be0e` | First seven-starter evaluation. The initial eight-step Wan preset produced visibly distorted frames. |
| 0.4.0-beta.8 | `b7d3f1690132c950e6f39f715d22beedeba05f525fa7a6b21c1a879644d3599b` | 393 files, 38,408,523 bytes. Wan uses 30 steps at 512 × 288. Storage checks verify retained byte ranges before marking a media model downloaded. |
| 0.4.0-beta.9 | `3dc3f6bd81f961a4bca6e888ead409ac2dee41519d771c9c0c7901355f8ea037` | 393 files, 38,408,791 bytes. Fixes the first-download check for GGUF headers stored across multiple reads. |

The first evaluation used sandboxed Chrome 159.0.8154.60 on Windows and 159.0.8154.107 on macOS and Ubuntu. Browser support depends on the hardware adapter, available memory, codec and storage. Strix Halo used the stock browser with no experimental flags, forced adapter, GPU test dispatch or restricted model access. Its five GPU starters must stay blocked while Chrome exposes no hardware adapter. CPU runs use WebAssembly.

The private runner authenticates same-origin site GETs through a test-only process. Anonymous requests, return paths, security headers, framing and a local session rehearsal are separate checks. The live interactive **Continue with ChatGPT** check remains pending at the owner's request. No external invitations were sent.

## How timings and outputs are checked

Elapsed time starts at **Run on device** and ends when the result appears. Cold includes model transfer from an empty origin in a dedicated profile. Cached is a saved workflow after restarting Chrome. New cached creates another workflow in the same profile after another restart. Shared uses the single-image editor's Qwen snapshot for two-image editing. A new prompt can request additional language embedding rows. Upgrade explicitly uses a previously verified profile in a newer build and blocks further weight downloads. Resuming an interrupted attempt does not count as a fresh cold run. Metadata checks can require network access even when zero weight bytes are transferred.

The runs share bandwidth and may overlap unrelated machine use. These timings are individual end-to-end observations. They cannot establish a Python versus JavaScript speed ratio. The tests use fixed prompts, seed 821 where applicable, a red sailboat on an alpine lake and a second PNG of a fox. The browser tests compare result controls with downloaded bytes. Separate checks inspect decoded PNG pixels, TXT, H.264 MP4 samples, motion and WAV channels. A structurally valid file can still miss the requested subject.

## First evaluation

| Device | Task | Cold | Cached | New cached |
| --- | --- | ---: | ---: | ---: |
| Windows RTX 4080 | Image to text | 67.6 s | 6.5 s | 7.5 s |
| Mac mini | Image to text | 60.9 s | 14.9 s | 9.4 s |
| Strix Halo | Image to text | 44.0 s | 10.4 s | 8.4 s |
| Windows RTX 4080 | Depth | 16.1 s | 9.0 s | 9.1 s |
| Mac mini | Depth | 13.6 s | 7.9 s | 33.6 s |
| Strix Halo | Depth | 19.4 s | 11.9 s | 11.4 s |
| Windows RTX 4080 | Superseded video preset | 816.4 s | 17.6 s | 18.6 s |
| Mac mini | Superseded video preset | 1,166.4 s | 23.0 s | 23.5 s |
| Windows RTX 4080 | Qwen single edit | 1,109.3 s | 96.6 s | 107.2 s |
| Mac mini | Qwen single edit | 773.3 s | 57.1 s | 57.1 s |

Qwen transferred 8.34 GB per machine. Using the same download for the first two-reference edit took 110.3 s on Windows and 70.7 s on the Mac. Each requested another 24,159 bytes of text embeddings. The two subsequent runs on each machine used zero additional weight bytes. Windows took 106.8 s and 104.8 s. The Mac took 66.1 s both times. The single edit changed the sail from red to yellow. The two-reference edit placed the fox on the boat. Both tasks are restricted to the owner's two approved evaluation machines.

Captioning and depth also passed real Stop and retry, with the same results within each machine. The Mac needed one retry after a page navigation timed out before the depth Stop check. On the same PNG, Windows mentioned the lake and snow without the boat, macOS mentioned a boat and rocks, and Linux described a boat and snowy mountains. Playground depth appeared in Studio after download and disappeared from the picker after removal. The last preview stayed visible. Edge on Windows also passed the cold and cached CPU runs.

Wan transferred about 5.34 GB per machine and zero weight bytes for each restarted run. The first 256 × 144, nine-frame outputs passed codec and playback checks on both devices but were visibly distorted. Isolated Windows comparisons at 512 × 288 with the same prompt and seed showed a recognizable boat at 28 steps for nine frames. Extending to 17 frames with 20 steps caused breakup near the end. At 30 steps, 17 frames held together. The model drew a small motorboat in place of the requested sailboat. These diagnostic comparisons informed the final preset and are excluded from release timings.

## Music cache regression

Beta.7 produced five-second, two-channel 48 kHz WAVs after a fresh 10.61 GB transfer per machine. Windows took 1,470.5 s and the Mac took 1,037.6 s. Both failed the saved restart transfer check. Windows received another 4,712,456 bytes and macOS received 4,712,474 bytes in a traced repeat. Both repeated 66 weight GETs. The samples sounded instrumental. The supplied lyrics were not clearly audible. FFprobe confirmed stereo float PCM at 48 kHz. FFmpeg measured −14.4 LUFS and a −1.0 dBFS true peak.

The installed Diffusers.js preview's direct SafeTensors byte-range reads bypass the ordinary tensor cache for some ACE-Step parameters. We measured 58 distinct text embedding rows with four duplicate reads, a silence tensor and three convolution parameters. The website now verifies these responses against the selected model metadata and retains only those missing ranges in the same model store. A failed write prevents the new completion receipt. Changing prompts can require other rows.

On beta.8, the old ACE cache correctly appeared as **Partial download**. Windows recovered with 4,701,687 bytes and the Mac with 4,701,750 bytes. The check allowed only the previously identified rows and parameter ranges. Both switched to **Downloaded** after a successful run. Saved and fresh workflows produced byte-identical WAVs on each host without any more model bytes. These are repair and restart checks, separate from beta.7's failed cache check.

## Full beta.8 results

Each row covers **Choose model → Run → review → Run on device → preview → download → save → reopen**. Both restart columns transferred zero additional weight bytes on all 16 device and starter combinations. The Linux browser also blocked all five GPU paths before any model request. CPU depth and caption passed actual Stop and retry on each machine. Removing a shared depth model removed its Downloaded entry in Studio without discarding the preview.

| Device | Task | First test | First run | Saved workflow | New workflow |
| --- | --- | --- | ---: | ---: | ---: |
| Windows | Text to image | cold | 358.8 s | 14.6 s | 14.6 s |
| Windows | Depth | cold | 14.6 s | 7.0 s | 6.4 s |
| Windows | Caption | cold | 51.1 s | 7.5 s | 7.0 s |
| Windows | Video | upgrade | 126.0 s | 123.4 s | 123.0 s |
| Windows | Music | repair | 24.3 s | 19.3 s | 15.7 s |
| Windows | Image edit | upgrade | 108.7 s | 106.2 s | 104.2 s |
| Windows | Two references | upgrade | 105.2 s | 105.2 s | 106.3 s |
| Mac mini | Text to image | resume | 213.7 s | 26.0 s | 23.7 s |
| Mac mini | Depth | cold | 7.3 s | 7.4 s | 5.3 s |
| Mac mini | Caption | cold | 197.4 s | 10.4 s | 8.4 s |
| Mac mini | Video | upgrade | 520.1 s | 588.2 s | 565.8 s |
| Mac mini | Music | repair | 36.1 s | 35.4 s | 35.6 s |
| Mac mini | Image edit | upgrade | 100.7 s | 131.6 s | 124.5 s |
| Mac mini | Two references | upgrade | 139.8 s | 177.3 s | 164.8 s |
| Strix Halo | Depth | cold | 8.9 s | 4.3 s | 4.9 s |
| Strix Halo | Caption | cold | 24.0 s | 6.4 s | 6.4 s |

The Mac's first Bonsai transfer stopped on a network error after 2,128,386,470 weight bytes. A second clean profile stalled after 819,104,868 bytes. The first retry of the larger partial download received 153,445,333 more bytes before another network error. The next attempt recognized **Partial download**, received 1,048,495,315 bytes and completed the image. The row reports only that attempt. Its two reopens matched the result. The earlier [beta.5 record](STUDIO-BETA.md) covers the original uninterrupted cold test. The Mac's CPU checks were also rerun after interruptions. The initial new-draft video attempt timed out before inference. The table uses the completed reruns.

The MP4 file hashes differed between Mac runs. FFmpeg decoded all three to the same video hash, `ae6cc55aa8620d26b58c51203114ffa1fafc27d037b3d60343ce7694e3c9b302`. The Windows MP4s were byte-identical. Both hosts showed a motorboat. The requested lyrics did not come through clearly. Qwen produced a clear yellow sail and a small animal on the boat in the separate two-reference test. Each task's PNGs and the music WAVs matched across same-device repeats. Windows also passed the desktop file handoff test.

## Video cache regression

An extra beta.8 test on Edge 159.0.4402.55 started without the earlier Chrome profiles. It generated and played the clip, then failed at **Choose model → Downloaded**. The UMT5 GGUF reader grew a metadata buffer across three requests ending at 4,194,304, 5,242,880 and 6,553,600 bytes. The cache checker also expected the final two reads in the tensor store. The earlier Chrome upgrade tests had reused metadata and missed this problem.

Beta.9 recognizes only the contiguous reads that build that metadata buffer. It still checks later tensor reads, even when the bytes overlap the end of the header. The new regression failed before the fix, then passed with checks for a truncated header and a missing tensor byte. A fresh Windows Edge test used the exact beta.9 build over loopback. It started with no origin data, transferred 5,335,056,035 bytes in 327 weight requests, produced a playable MP4 in 536.3 seconds and found Wan under **Downloaded** after reload.

## Live beta.9 results

On 17 December 2026, the owner-only deployment passed all 16 available end-to-end runs in Chrome. This table shows new drafts using the previous model downloads on the same HTTPS site. Every completed run transferred zero additional weight bytes. These are individual observations under different loads. The Mac's video times in particular varied between runs.

| Starter | Windows | Mac mini | Strix Halo |
| --- | ---: | ---: | ---: |
| Text to image | 16.6 s | 17.0 s | Blocked |
| Depth | 4.9 s | 4.4 s | 3.9 s |
| Caption | 7.4 s | 7.5 s | 6.4 s |
| Video | 124.9 s | 252.3 s | Blocked |
| Music | 21.1 s | 20.4 s | Blocked |
| Image edit | 108.3 s | 57.1 s | Blocked |
| Two references | 104.2 s | 66.1 s | Blocked |

All three machines also repeated depth estimation in an empty profile and then reopened a saved depth workflow. Windows took 13.1 s and 5.4 s, the Mac 8.4 s and 4.3 s and Strix Halo 6.4 s and 3.5 s. Each profile transferred 27.3 MB of weights initially, then zero. Video and both image editors passed cache upgrades with no new weight requests. ACE used the repaired download. Compared with beta.8 on each device, the decoded video frames, the music WAV and both edited PNGs matched. The Mac's text-to-image result matched the earlier uninterrupted beta.5 run as well.

All three browsers verified 393 hosted files against this build and got 401 for each anonymous request. The signed-out pages offered the correct sign-in return paths. External framing was blocked and same-origin Studio worked. Signed-in test traffic used the private runner. The owner's manual sign-in check remains outstanding. No invitations were issued. Before inviting anyone, remove the two Qwen evaluation paths from the invite build or obtain applicable rights and requalify the revised build.

The first downloads of Wan, ACE and Qwen for the two Chrome machines accounted for approximately 48.6 GB of weight transfers. The supplementary Edge runs used another 10.7 GB to reproduce and then verify the first-download fix. These figures exclude the original image generator, CPU tests, failed transfers, headers and supporting files.

## Reproduction

Use Node 24 and sandboxed Chrome. Work from the website checkout. Keep release receipts, profiles, examples and outputs outside the published site and Git. Use fresh directories for new release receipts. The desktop handoff test uses an existing verified image and tests the imported JSON and PNG resize workflows. It does not run desktop diffusion.

```sh
npm run verify
node --test tests/media*.test.mjs
node tests/media-stop.mjs
node tests/studio-file-roundtrip.mjs
node tests/studio-documents.mjs
node tests/beta-rollback.mjs output/studio-beta7/win/dist dist
node scripts/release.mjs --out output/studio-beta8/final.json
node scripts/site-worker.mjs dist output/studio-beta8/final.json output/studio-beta8/final.mjs
node tests/site-worker.mjs output/studio-beta8/final.mjs output/studio-beta8/final.json
node tests/owner-session.mjs --rehearse output/studio-beta8/final.mjs
node tests/private-frame.mjs
```

The verified build used `HF_HUB_OFFLINE=1` with the pinned client source, packages and gallery already available. The simulated media worker test checks Stop, retry, late-result rejection, draft invalidation and byte identity. Run it on a supported GPU browser. It performs no inference. Review-only runs check the selected model, inputs, consent, cancellation and restored settings with downloads blocked.

```sh
node tests/media-live.mjs --live --task=wan --review-only
node tests/media-live.mjs --live --task=ace --review-only
node tests/media-live.mjs --live --task=qwen --review-only --research-evaluation
node tests/media-live.mjs --live --task=multi --review-only --research-evaluation
```

Stage the verified tree, metadata, tests, protocols and two nonuniform 256 × 256 input PNGs at `output/upscale/input.png` and `output/upscale/reference.png` under each isolated QA directory. Use the same fixtures across devices. See [private hosting](PRIVATE-HOSTING.md) for the credential procedure. Do not put a credential in a URL, shell argument, environment file or browser storage.

```sh
node scripts/release.mjs --check output/studio-beta8/final.json
node tests/beta-rollback.mjs ../studio-beta7/dist dist
node tests/studio-controls.mjs
node tests/choose-run.mjs
node tests/studio-file-roundtrip.mjs
node tests/studio-documents.mjs
node tests/private-login.mjs https://modiff-web-beta.jovialkayak512.chatgpt.site
node tests/private-run.mjs caption captionWarm newCaptionWarm captionStop depth depthWarm newDepthWarm stop shared
```

For GPU checks on Strix Halo, use the passive mode and blocked workflows.

```sh
node tests/private-run.mjs preflight framing studio passive blocked wanBlocked aceBlocked qwenBlocked multiBlocked
```

On the two approved machines, run GPU jobs sequentially per machine. The named Qwen and multi runs require prior explicit acceptance of the [Qwen research license](https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo/blob/main/LICENSE) for private evaluation. Use the first media sequence for clean downloads. The second media sequence specifically checks migration from beta.7 to beta.8 using those verified prior sessions. The ACE repair command requires the observed beta.7 restart failure. It permits only the small missing ranges. Do not treat a migration or repair as a second cold download.

```sh
node tests/private-run.mjs preflight framing studio gpu
node tests/private-run.mjs choose warm newWarm
node tests/private-run.mjs wan wanWarm newWanWarm ace aceWarm newAceWarm
node tests/private-run.mjs qwen qwenWarm newQwenWarm multiShared multiWarm newMultiWarm
node tests/private-run.mjs wanUpgrade wanWarm newWanWarm aceRepair aceWarm newAceWarm qwenUpgrade qwenWarm newQwenWarm multiUpgrade multiWarm newMultiWarm
```

For an interrupted Bonsai transfer, preserve its private QA profile, the original failed receipt, and the corresponding empty-cache check. Run `node tests/private-run.mjs chooseResume warm newWarm` from that same QA directory. The run requires a partial download, measures the remaining requests separately and verifies the completed model appears in the restored picker. Keep the failure record alongside the retry. For video, the command `ffmpeg -v error -i result.mp4 -map 0:v -f hash -hash sha256 -` compares decoded frames across runs.

Consolidate only the test receipts and output media under `output/studio-beta{7,8}/{win,mac,strix}/output`. Keep browser profiles on the originating devices. Verify the original and upgraded results separately.

```sh
node tests/media-evidence.mjs output/studio-beta7 wan qwen multi --beta7
node tests/media-evidence.mjs output/studio-beta7 --ace-failure
cd output/studio-beta8/win
node tests/studio-evidence.mjs ..
node tests/media-evidence.mjs .. wan ace qwen multi
cd ../../..
```

### Final cache and upgrade checks

For beta.9 use the same build and hosting checks with `output/studio-beta9` and the beta.8 rollback tree. The full website gate passed 69 unit and contract tests plus the packaged browser checks, including 56 starters, seven supported graphs, 32 input changes with Undo and seven guarded exports. The four local review-only media cases passed without downloading models. Both remote machines passed the build digest, rollback, Studio controls, chooser, desktop workflow file and document checks. The Windows worker tests verified GET and HEAD on 393 files, aliases, unsupported methods and missing paths.

For the extra Windows test, use Edge with the loopback build. These commands can transfer several gigabytes. The last two produced clips in 120.9 s and 119.4 s with zero weight bytes.

```powershell
$env:PLAYWRIGHT_CHANNEL = 'msedge'
node tests/media-live.mjs --task=wan --live
node tests/media-live.mjs --task=wan --live --cached
node tests/media-live.mjs --task=wan --live --cached --new-draft
Remove-Item Env:PLAYWRIGHT_CHANNEL
```

For the private site, keep the isolated browser profiles in the sibling beta.7 and beta.8 QA directories. These are specific migration tests. They require existing successful results on each original device. The music check validates the failed beta.7 restart and the successful beta.8 repair series before reusing the repaired profile. Use a separately staged beta.9 tree, with a `win` subdirectory on Windows and the release directory itself on the two SSH machines. Run the guest check on each host. Use the GPU command on Windows and Mac only, and the passive command on Strix Halo.

```sh
node tests/private-login.mjs https://modiff-web-beta.jovialkayak512.chatgpt.site
node tests/private-run.mjs preflight framing studio gpu wanUpgrade qwenUpgrade multiUpgrade aceUpgrade chooseUpgrade depth depthWarm depthUpgrade captionUpgrade
node tests/private-run.mjs preflight framing studio passive blocked wanBlocked aceBlocked qwenBlocked multiBlocked depth depthWarm depthUpgrade captionUpgrade
```

After collecting only the receipts and downloaded results, run the following against the final static build. These checks verify individual upgrade runs. They do not mark them as new cold or three-run series.

```sh
node scripts/release.mjs --check output/studio-beta9/final.json
node tests/studio-evidence.mjs output/studio-beta9 --upgrades-only
node tests/media-evidence.mjs output/studio-beta9 --upgrades-only
```
