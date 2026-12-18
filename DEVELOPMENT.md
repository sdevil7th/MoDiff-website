# Local development and testing

MoDiff Web runs on loopback without signing in. Inference runs in browser workers. A first run can contact Hugging Face to download the model after confirmation.

## Run the editor

Use Node 24, Git and Chrome. Start from the website directory and run `npm ci --ignore-scripts` once after a fresh checkout. The scripts prepare the pinned editor, gallery and notices. Only one edition can own the generated editor directory at a time. Stop the first server before switching editions or running a build in that checkout.

| Edition | PowerShell command | Open |
| --- | --- | --- |
| Owner, seven browser workflows | `$env:MODIFF_EDITION='owner'; npm run dev -- --port 5173 --strictPort` | [Studio](http://127.0.0.1:5173/app/) |
| Invite, five browser workflows | `$env:MODIFF_EDITION='invite'; npm run dev -- --port 5174 --strictPort` | [Studio](http://127.0.0.1:5174/app/) |

The default is owner when the variable is unset. Use the same port, host and browser profile when testing the Downloaded filter. A different port, localhost versus 127.0.0.1, a different browser profile, or switching to an HTTPS site creates a separate store. Desktop model files stay separate. The disposable test profiles do not preload a personal browser.

## Repeat the checks

Choose an edition above in the shell. With its server stopped, run these from the same checkout. The smoke suite starts and closes a real Vite development server, checks the host and editor separately, and verifies the notices for this edition. It initializes the actual worker modules with non-executing inputs, tests the picker in Chrome, and exercises edit workflow exclusions for the invite edition. No model download is needed for this suite.

```powershell
npm run prepareAssets
node tests/dev-smoke.mjs
```

For live tests, use a 256 × 256 PNG at `output/upscale/input.png`. The following command prepares one from the approved gallery on a fresh checkout. Skip this step if the fixture already exists.

```powershell
node --input-type=module -e "import sharp from 'sharp'; import fs from 'node:fs/promises'; await fs.mkdir('output/upscale',{recursive:true}); await fs.writeFile('output/upscale/input.png',await sharp('public/gallery/fox-preview.webp').resize(256,256).png().toBuffer(),{flag:'wx'})"
```

| Command | Scope |
| --- | --- |
| `node tests/dev-smoke.mjs --live` | Fresh Chrome profiles for depth and captions, about 290 MB total. Restart twice per workflow. Validate the review dialog for music and video on supported devices or verify the unavailable state on Linux. |
| `node tests/dev-smoke.mjs --live --generate` | Also generate a real image on supported Windows or Mac hardware. Adds about 3.3 GB. |
| `node tests/dev-smoke.mjs --live --all-workflows` | Invite edition only. Check the device and picker, then run video, music, image, depth and caption from an empty profile per workflow. Repeat each after two Chrome restarts with a saved draft and a fresh draft. Allow about 19.5 GB of downloads per GPU machine. The Linux check runs depth and caption and verifies that GPU workflows block before downloading. |
| `node tests/media-live.mjs --dev=invite --live --task=wan` | With the invite dev server already running, generate video. About 5.34 GB for the first run. |
| `node tests/media-live.mjs --dev=invite --live --task=ace` | With that server running, generate music. About 10.61 GB for the first run. |

For the two standalone media tests, repeat with `--cached` and then `--cached --new-draft` against the same origin. The standalone commands require choosing to run each model. Store test profiles outside source control. The two research-only Qwen editing workflows stay in the owner edition.

Use an empty QA directory for each machine and a fresh evidence directory for each suite. Copy the same PNG to all three machines. After the suite exits successfully, collect only receipts, screenshots and results under `output/dev-full/<host>/output/dev/invite/` using `win`, `mac` and `strix` for the hosts. Preserve the subdirectories and exclude browser profiles. Never combine a failed rerun with older results. Check the saved files and transfer records with the command below. Insert a host name immediately before `--input` to check one machine.

```powershell
node tests/dev-evidence.mjs output/dev-full --input=output/upscale/input.png
```

The verifier checks the fixed prompts, model choices, device reports, initial storage state, series across restarts, download counts and saved output. It checks decoded PNG pixels, caption text, two decoded video frame fingerprints recorded by the browser and stereo WAV samples. The default input hash when `--input` is omitted refers to the sailboat image used for the December test.

## What went wrong in development

Vite served the outer app's HTML at both `/studio/` and `/notices.txt`. A 200 response or the correct edition marker alone failed to detect the problem. The dev middleware now resolves the editor to its exact public file with the editor's policy and serves plain text from the same credits generator used by the release build. The regression test checks for the editor bridge script and rejects a second Vite host page.

The first live depth test also stalled when Vite optimized Transformers.js on demand and reloaded the page. We stopped that isolated run. Vite now prepares the two lazy worker dependencies on startup. This prepares JavaScript packages and leaves model weights untouched. The dev tests distinguish the local Vite reload socket from any unexpected socket, separate dev output from preview and hosted test records, and fail if the main page navigates while awaiting a result.

## Initial development checks on 18 December 2026

Windows ran the seven-workflow host with `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`, checked the model picker and ran real depth and caption workflows with fresh, saved and new drafts. The Windows invite tests used the project Vite configuration. The Mac and Linux runs used separate loopback Vite servers with the same source and a copy of the prepared invite editor from the audited static tree. The remote runs exercised the dev host and browser workers. They did not rebuild the paired editor from source on those machines.

The Windows and Mac invite command was `node tests/dev-smoke.mjs --live --generate` with `MODIFF_EDITION=invite`. Strix Halo ran `node tests/dev-smoke.mjs --live` in that edition with the stock Chrome configuration. Browser versions were Chrome 159.0.8154.60 on Windows and 159.0.8154.107 on the Mac and Ubuntu. The two CPU workflows on the Windows owner server used `node tests/choose-run-live.mjs --dev=owner --live --task=depth` and `--task=caption`, each repeated with `--cached` and `--cached --new-draft`. The Mac and Linux also completed the default `node tests/dev-smoke.mjs`. Windows ran `node tests/choose-run.mjs --dev=owner`, `node tests/dev-workers.mjs --dev=invite` and the invite UI checks in the live suite.

| Device | Edition | Workflow | Empty cache | Saved workflow | Fresh workflow with model cached |
| --- | --- | --- | ---: | ---: | ---: |
| RTX 4080 | Owner | Depth | 19.7 s | 2.9 s | 2.9 s |
| RTX 4080 | Owner | Caption | 48.2 s | 5.5 s | 5.0 s |
| RTX 4080 | Invite | Image | 410.8 s | 15.7 s | 21.9 s |
| RTX 4080 | Invite | Depth | 13.1 s | 2.9 s | 2.9 s |
| RTX 4080 | Invite | Caption | 39.2 s | 5.0 s | 4.9 s |
| Mac mini | Invite | Image | 389.4 s | 26.0 s | 28.6 s |
| Mac mini | Invite | Depth | 5.9 s | 2.8 s | 2.8 s |
| Mac mini | Invite | Caption | 35.7 s | 5.4 s | 5.4 s |
| Strix Halo | Invite | Depth | 6.9 s | 2.9 s | 2.9 s |
| Strix Halo | Invite | Caption | 33.5 s | 4.9 s | 4.9 s |

The 30 successful runs above exclude the interrupted first depth test before the optimization fix. Timings include first downloads over a shared connection and measure confirmation to preview. All 20 restarts transferred zero model weight bytes. `node output/dev/aggregate.mjs` verified the isolated QA receipts against the PNG pixels and caption text. Repeat outputs matched within the same machine and edition. The Windows picker with a downloaded depth model and the generated image on the Studio canvas were inspected visually.

This first pass covered video and music selection, settings, confirmation review, cancellation and save/reopen on Windows and Mac. It stopped before generation. On Strix Halo the three GPU actions were blocked before a model request. The invite suite verified the five choices and desktop-only treatment of both editing tasks. No Qwen weights were requested.

The Windows production checks were `npm run lint`, `npm test` (72 passed), `npm run build`, `node scripts/release.mjs --check output/invite-1/owner.json`, `npm run build:invite`, `node scripts/release.mjs --check output/invite-1/final.json`, `node tests/choose-run.mjs`, `node tests/invite.mjs`, `node tests/media-stop.mjs`, `node tests/invite-worker.mjs` and `git diff --check`. Both production manifests matched the previously tested files. The media stop test simulates worker cancellation. The [earlier packaged results](INVITE.md) cover real video and music output.

## Full five-workflow dev run on 18 December 2026

The invite edition ran on the real Vite server at `http://127.0.0.1:5174` on each machine. The isolated source archive had SHA-256 `5595609cc444f444ebf57e8f3cf13156dae8a673dd2ded639dc8d1d3f4e9ce9d`. It used the prepared invite editor as a public asset. We verified that editor against the invite manifest with `node scripts/release.mjs --check output/invite-1/final.json`. The host and workers used the development server. No static preview, sign-in or hosted endpoint was involved.

Each row covers a real run from Choose model through review and confirmation, preview, download, save and reopen. Every first run began with empty model stores. The second run opened the saved workflow after restarting Chrome. The third selected the same downloaded model in a new workflow after another restart. Times are individual measurements from confirmation to preview. First runs include shared network time. The inputs, seed 821 and short generation presets were fixed.

| Machine | Workflow | Empty cache | Saved draft | New draft with cache |
| --- | --- | ---: | ---: | ---: |
| RTX 4080 | Text to image | 388.5 s | 16.3 s | 17.8 s |
| RTX 4080 | Depth | 12.1 s | 2.9 s | 2.9 s |
| RTX 4080 | Caption | 37.0 s | 4.9 s | 4.9 s |
| RTX 4080 | Video | 880.0 s | 122.0 s | 122.3 s |
| RTX 4080 | Music | 1348.6 s | 17.8 s | 15.2 s |
| Mac mini M6 | Text to image | 267.7 s | 27.5 s | 25.7 s |
| Mac mini M6 | Depth | 5.4 s | 2.8 s | 2.8 s |
| Mac mini M6 | Caption | 20.5 s | 5.4 s | 5.3 s |
| Mac mini M6 | Video | 917.8 s | 252.3 s | 252.3 s |
| Mac mini M6 | Music | 1146.5 s | 13.4 s | 19.0 s |
| Strix Halo | Depth | 7.9 s | 2.8 s | 2.8 s |
| Strix Halo | Caption | 47.6 s | 4.9 s | 4.9 s |

The final set contains 36 successful runs. All 24 repeat runs downloaded zero model weights. GPU workflows still made metadata requests. These results cover cache reuse with the same settings and inputs. They do not establish offline execution. The invite picker exposed five browser workflows and kept both Qwen editing tasks desktop-only.

**Output checks.** The tests compared the downloaded files to the Studio results, inspected PNG pixels and caption text, decoded video frames and checked both stereo channels. All 17 frames in each 512 × 288, 16 fps MP4 and all five seconds of 48 kHz stereo audio matched across the three runs on each machine after decoding with FFmpeg. The Mac MP4 files differed at the container level. Visual review showed a moving red motorboat where a sailboat was requested. The guitar tracks sounded instrumental despite the requested vocals. These are short functional examples.

**Mac retries.** The first video and music loads failed after receiving 2.22 GB and 3.73 GB respectively. Both dialogs showed a partial download. Chrome logged two failed HTTPS requests to the Hugging Face CDN just before the music failure. The precise cause of the video failure was not recorded. We retained the failure records and retried from empty profiles. Chrome updated between the first caption run and its first restart. The verifier rejected mixed versions. We repeated the device, picker, invite, depth, caption and video checks on 159.0.8154.108. The table excludes failures and earlier Chrome runs. Windows used 159.0.8154.60 and Strix Halo used 159.0.8154.107.

**Strix Halo.** Stock Linux Chrome exposed no hardware WebGPU adapter. The three GPU actions were blocked before a model request with empty storage. For a separate cache check we copied only public pinned model data from disposable Windows profiles, using the earlier dev image cache and this run's media caches. After restarting Chrome, the test compared SHA-256 for 172 image ranges, 322 video ranges and 500 music ranges. All three appeared under Downloaded with the device explanation. Run stayed disabled. There were no external requests or model workers. These six checks produced no media and are excluded from the run count. The temporary Linux copies were removed.

### Commands and verification

We ran `npm ci --offline --ignore-scripts --no-audit --no-fund` in the isolated directories. With `MODIFF_EDITION=invite` set, `node tests/dev-smoke.mjs --live --all-workflows` completed on Windows and Strix Halo. On the Mac we repeated the suite with request failure logging and then ran individual checks against the same loopback Vite configuration after the interrupted downloads. The local QA wrappers were `NODE_OPTIONS=--import=./network-diag.mjs node continue-qa.mjs depth caption generate ace` and `NODE_OPTIONS=--import=./network-diag.mjs node updated-chrome.mjs`. They used the same tests and options below. No request responses were substituted.

```sh
node tests/device-check.mjs --dev=invite --compute
node tests/choose-run.mjs --dev=invite
node tests/invite.mjs --dev=invite
for task in depth caption generate wan ace; do
  case "$task" in
    wan|ace) testfile=tests/media-live.mjs ;;
    *) testfile=tests/choose-run-live.mjs ;;
  esac
  node "$testfile" --dev=invite --live --task="$task"
  node "$testfile" --dev=invite --live --task="$task" --cached
  node "$testfile" --dev=invite --live --task="$task" --cached --new-draft
done
```

The following checks ran on the collected local evidence. The HTML report and its helpers live in the ignored QA directory. Playback, image decoding and all three machine tabs passed with Chrome offline at 360 and 1320 px. The evidence verifier also rejected a deliberately different input PNG. Lint, all 72 tests and the whitespace check passed.

```powershell
node tests/dev-evidence.mjs output/dev-full --input=output/upscale/input.png >output/dev-full/results.json
node output/dev-full/build-report.mjs
node output/dev-full/check-report.mjs
npm run lint
npm test
git diff --check
```

For each downloaded MP4 we used `ffmpeg.exe -v error -i $p -map 0:v -f hash -hash sha256 -` and for each WAV we used `ffmpeg.exe -v error -i $p -map 0:a -f hash -hash sha256 -`, with `$p` pointing at the file. The separate Linux test used `node blocked-warm.mjs "$task" "$seed" "$sha"` in the QA directory, once per model with its own verified cache archive.

After verification we ran `node remove-qa-models.mjs` in each isolated QA directory. This local helper used Models → Remove model in the disposable profiles and reloaded the page. All 17 checks returned to Download required, including the two partial Mac downloads and the earlier Mac profiles. No personal browser profiles were used.

## Interrupted download tests

If a download stops, keep the site, port and browser profile unchanged.
Reopen the workflow or select the same browser model under **All supported**.
Click **Run**, check the saved amount and choose **Resume and run**.
Reopen the source PNG if Studio requests it. A partial model stays out of
**Downloaded**. Deleting the model, clearing site data, browser eviction
or changing the pinned revision can remove the benefit of the saved data.
The site does not start a background download when it opens.

An active GPU worker can continue a broken response from the first byte it
has yet to deliver. After a restart, [GPU models](src/generation/README.md)
reuse completed ranges and [CPU tools](src/assist/README.md) reuse complete
files and consecutive verified 4 MiB parts. Bytes between checkpoints can
transfer again. If a server ignores a CPU range request, that file restarts.
Network access may still be needed for metadata or an incomplete file.

For no-model tests, run these commands from the website root.

```powershell
node --test tests/download-recovery.test.mjs tests/assist-recovery.test.mjs tests/recovery-evidence.test.mjs
node tests/download-browser.mjs
```

The browser test closes a loopback socket after byte count 655393 of a
2 MiB response. It checks the suffix request, digest, retry count and safe
error messages. The next two commands are opt-in live network checks. Use
the invite edition, isolated QA directories, prepared assets and the input
PNG described above. Stop any other server on ports 5174 and 5175.

```powershell
$env:MODIFF_EDITION='invite'
node tests/download-cdn.mjs --live
node tests/dev-recovery.mjs --live
```

The CDN check transfers about 5 MB in a fresh browser. It injects a reader
error after 393249 bytes of a real 1 MiB response for each GPU model. The
first response provides the reference digest. The application must request
the exact suffix from the pinned origin and follow a second CDN redirect.
This check does not load a model or run a shader.

The Studio suite needs roughly 20 GB per supported GPU machine and 300 MB
on the current Linux CPU path. Allow extra disk space for profiles and test
outputs. It runs device and picker checks first. For each GPU model the
test interrupts subsequent weight requests after at least 450 MB. For
depth and caption it clicks Stop after the first ONNX checkpoint. Each
case reopens Chrome twice to resume and then run from the completed cache.
On Strix Halo the suite expects all three GPU actions to stop before any
download. Keep the [graphics precautions](STRIX-HALO.md) in effect.

To split a run, supply steps such as `preflight wan/interrupt` and then
`wan/resume wan/cached` to the same command in the same QA directory.
The other keys are `ace`, `generate`, `depth` and `caption`. A bare key runs
all three stages. Keep the same browser profile between stages. Preserve
failed attempts separately.

Copy the receipts and outputs as for the full suite, using
`output/restore/<host>/output/dev/invite/`. Exclude profiles. Run
`node tests/recovery-evidence.mjs output/restore` or append one host name.
The verifier recomputes saved totals, compares hashes and byte spans,
checks that the suffix requests avoid all saved bytes and checks the
downloaded results. The exact offsets are independent of Chrome's network
size counter, which can include framing overhead. For full decoded MP4 and
WAV comparisons, use the FFmpeg commands above on the resumed and cached
outputs.

### Recovery results on 18 December 2026

All 12 supported Studio workflows recovered on the same device, site and
profile after a browser restart. A second restart produced 12 more outputs
with zero weight downloads. Every resumed output matched the cached replay
and the previous clean run on that machine. The comparisons covered the
PNG pixels, caption bytes, all 17 video frames and all 240,000 stereo sample
pairs in each five-second WAV. We checked reproducibility with fixed inputs.
Prompt quality and fully offline operation were outside this check.

| Host and Chrome | Image | Video | Music | Depth | Caption |
| --- | ---: | ---: | ---: | ---: | ---: |
| RTX 4080 · 159.0.8154.60 | 744,502,528 | 512,379,328 | 503,511,040 | 4,194,304 | 12,582,912 |
| Mac mini M6 · 159.0.8154.108 | 521,701,888 | 512,379,328 | 524,484,864 | 4,194,304 | 12,582,912 |
| Strix Halo · 159.0.8154.107 | Blocked | Blocked | Blocked | 4,194,304 | 12,582,912 |

Figures are distinct saved weight bytes reused on the successful resume.
Requests overlapped zero saved bytes. We checked that the Linux GPU actions
made no model requests. All three machines passed the separate loopback and
CDN tests, including the final 500, 416 and stalled transfer messages.

The first Linux depth test clicked Stop before the checkpoint had committed.
We changed the test to await a confirmed write and repeated it. Windows
image generation encountered a second, unexpected interruption after the
controlled one. The cause was not captured. The next attempt retained
202,151,424 more bytes than the initial 542,351,104 and completed. We
checked both attempts for overlap and retained the failure record.

The initial live QA source archive had SHA-256
`2f7e2aa470709ff3e7209c8ecd2dabd80f557100b2b576973669be9a9173ad7b`.
The final archive was
`6ffc6a8aca12e8c0f3bfc9a001e346dd7a3659941d2db3557d5629eac72be28b`.
The only runtime delta was the 500, 416 and stalled transfer handling in
`src/generation/download.ts`. The successful Windows image retry and its
CPU runs used that final version. Both Chrome network checks and all 21
focused unit tests ran on the final source on every machine. The full
multi-gigabyte media runs were not repeated for the status change.

In isolated QA directories with the prepared invite editor and
`MODIFF_EDITION=invite`, the following commands split interruption and
recovery so the original receipts could be preserved.

```sh
# Windows and Mac
node tests/dev-recovery.mjs --live preflight wan/interrupt ace/interrupt generate/interrupt
node tests/dev-recovery.mjs --live wan/resume wan/cached ace/resume ace/cached generate/resume generate/cached depth caption
# Windows after the extra interruption, with an observation-only network logger
node tests/dev-recovery.mjs --live generate/resume generate/cached depth caption
```

The Strix Halo suite used the Linux preflight and CPU tasks. On Windows
`npm run verify` and `npm run verify:invite` each passed 93 tests, build,
artifact and browser checks. We ran `npm run prepareAssets` to restore
the owner dev editor. The local evidence checks were
`node tests/recovery-evidence.mjs output/restore` and the FFmpeg comparisons
above. The disposable test profiles returned to **Download required** after
using **Models → Remove model** and reloading. No release was published.

## Hosting

Use local development for these checks. The repository has a [Netlify configuration](netlify.toml) for the static five-workflow edition. No hosting account, ChatGPT session or Gradio process is needed to test locally. A new deployment and the access policy for that deployment are separate decisions.
