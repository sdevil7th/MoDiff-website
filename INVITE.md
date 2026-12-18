# MoDiff Web invite candidate

18 December 2026 · Historical packaged-build test record. Both HTTPS deployments were restricted to the owner. Neither is the selected release channel. No invitations, group access or DNS changes were made. Use [local development](DEVELOPMENT.md) for current testing.

| Site | Active version | Browser starters | Access |
| --- | --- | ---: | --- |
| [Invite candidate](https://modiff-web-invite.jovialkayak512.chatgpt.site/app/) | 0.4.0-beta.10 · site version 1 | 5 | Owner only, pending a separate invite decision |
| [Private evaluation](https://modiff-web-beta.jovialkayak512.chatgpt.site/app/) | 0.4.0-beta.9 · site version 8 | 7 | Keep owner only for private non-commercial evaluation |

## What to try

Open **Studio → New → Runs in browser**, then choose a workflow. Under **Model Setup → Choose model**, use **Browser compatible** for a first download or **Downloaded** for a model already stored by this origin and profile. Enter the prompt or add a PNG. Select **Run**, check the model and download size, then select **Run on device**. Save the workflow and download the result separately. Reattach temporary input files after a reload.

| Workflow | Browser model | Requirement |
| --- | --- | --- |
| Image to text | SmolVLM | CPU via WebAssembly |
| Depth estimation | Depth Anything V2 | CPU via WebAssembly |
| Text to image | Bonsai Image | WebGPU |
| Text to video | Wan 2.1 | WebGPU |
| Text to audio | ACE-Step 1.5 XL Turbo | WebGPU |

Start with depth or captioning on devices without WebGPU. A first download belongs to this browser profile on this site. The owner site, invite site and desktop installation do not share models or drafts. Moving a workflow file carries the graph. It cannot grant execution consent or transfer model files.

All 56 starters remain editable. The invite edition has 51 desktop-only workflows. The private edition has 49. Both image-editing starters keep their graph, settings and wires in the invite editor and require desktop execution. The invite build excludes the Qwen image-editing integration, pinned browser asset references, download and cache handlers, and consent UI. Desktop catalog entries and generic third-party library names may still mention Qwen. The release contains no model weights.

## Previous packaging procedure

Use Node 24 and a sandboxed desktop Chrome. From a new checkout, run `npm ci --ignore-scripts`. Build one edition at a time. The default `npm run verify` produces the owner build. `npm run verify:invite` sets the edition for both the editor and host, verifies the resulting application and preserves the exact static tree under `output/releases/invite-<build digest>`. Do not send a default build to the invite site. The package command checks its explicit target edition against the receipt and all files. Use fresh output filenames for a new candidate.

```sh
npm run verify:invite
node scripts/release.mjs --out output/invite-1/final.json
node scripts/release.mjs --check output/invite-1/final.json
node scripts/site-worker.mjs invite dist output/invite-1/final.json output/invite-1/intent.mjs
node tests/site-worker.mjs output/invite-1/intent.mjs output/invite-1/final.json
node tests/owner-session.mjs --rehearse output/invite-1/intent.mjs
node tests/private-frame.mjs
```

The initial `final.mjs` and the repackaged `intent.mjs` are byte-identical. The local rehearsal was run with `final.mjs` and repeated using the new path. The candidate has 393 files and 38,323,163 bytes. Its static digest is `6876e22f2d4ddc718cae12d7150fa1450a7b571d1a3b1ffa8b7059cdb594dc28`. The packaged Worker module SHA-256 was `dbdfdef909e7054016020f68517716d493060bca8110745b323b2044fd307681` before upload.

The existing owner site retains static digest `3dc3f6bd81f961a4bca6e888ead409ac2dee41519d771c9c0c7901355f8ea037`. Its [seven-workflow run evidence](STUDIO-BETA8.md) remains separate. On all three machines we rechecked its protected files, policies and Studio behavior using `node tests/private-run.mjs preflight framing studio` and opened both editing pickers in the unchanged seven-starter launcher with `node tests/private-run.mjs ownerBindings`. These checks used the beta.9 static tree and the owner origin in an isolated QA directory. A separate local owner build of beta.10 passed verification with seven browser bindings and both research review screens. It was never deployed. Neither research model inference nor downloads were repeated for this release.

## Verification

The Windows build checks passed 72 tests for each edition. Checks covered the 56 native starters, 32 image input changes with Undo and seven guarded nested exports. A stale owner distribution supplied through the UI test environment cannot override the invite candidate. Regressions include a mixed editor, private worker assets, wrong package target, a stale owner model choice and imported edit workflows. The owner build correctly failed the invite-specific test. The earlier packaging code accepted a wrong target and now rejects it. Simulation covers cancellation of late media responses and device loss.

```sh
npm run verify
node tests/media-live.mjs --live --task=qwen --review-only --research-evaluation
node tests/media-live.mjs --live --task=multi --review-only --research-evaluation
npm run verify:invite
node --test tests/*.test.mjs
node tests/starters.mjs
node tests/studio-controls.mjs
node tests/choose-run.mjs
node tests/studio-documents.mjs
node tests/studio-file-roundtrip.mjs
node tests/invite.mjs
node tests/invite-worker.mjs
node tests/media-stop.mjs
node tests/beta-rollback.mjs output/studio-beta9/win/dist dist
node tests/site-worker.mjs
```

The rollback rehearsal uses isolated local copies and a single local origin. It preserved the saved prompt and Library entry across the change in both directions. The first check refused the unlisted beta.9 digest. We added the known digest and reran it. Never roll the invite site back to a seven-workflow build. If the first version needs to be withdrawn, keep it restricted to the owner.

### Hosted tests

Use separate, isolated QA directories on each machine. The private runner reads one credential from a protected input stream, scopes it to the target site and passes it to the browser tests in memory. Keep credentials, profiles and test outputs outside version control. The commands below group the actual checks by machine. The remote runs use the same commands through the runner's SSH option. Access tests use the real HTTPS origin. An interactive account sign-in remains a separate test.

```sh
# All machines
node tests/private-login.mjs https://modiff-web-invite.jovialkayak512.chatgpt.site
node tests/private-run.mjs preflight framing studio invite
node tests/private-run.mjs inviteWorker
node tests/private-run.mjs depth depthWarm newDepthWarm stop shared caption captionWarm newCaptionWarm captionStop

# Windows and Mac mini
node tests/private-run.mjs gpu
node tests/private-run.mjs choose warm newWarm wan wanWarm newWanWarm ace aceWarm newAceWarm

# Strix Halo
node tests/private-run.mjs passive blocked wanBlocked aceBlocked

# After collecting only the isolated receipts and result files
node tests/studio-evidence.mjs output/invite-1
node tests/media-evidence.mjs output/invite-1 wan ace
```

On each machine every authorized file matched the build, all 393 unauthenticated file requests returned 401 and the framing and security policy checks passed. The launcher, model picker, Models view, selection, save, export, import, reload and rejection of an old private selection were exercised on the actual site. Direct messages to the deployed media worker for both excluded tasks returned an error before any model request. Local session rehearsal tested the edition, draft restoration, direct Studio entry and sign-out. It cannot prove interactive ChatGPT login.

### Machine results

Sandboxed Chrome ran all five workflows on Windows RTX 4080 (159.0.8154.60) and Mac mini M6 (159.0.8154.107). On Ubuntu Strix Halo (159.0.8154.107), Chrome exposed no hardware WebGPU adapter. Image, video and music creation were blocked before any model request. We left the stock graphics settings in place. Both CPU workflows ran successfully. There were 12 first runs with empty caches and 24 repeat runs with zero transferred weight bytes. GPU runs still made metadata requests. Actual cancellation and retry passed for caption and depth on all three machines. The Playground to Studio cache test also verified that removal updates the picker and preserves the current preview.

| Device | Task | First run | Saved workflow | New workflow |
| --- | --- | ---: | ---: | ---: |
| Windows | Text to image | 475.6 s | 16.6 s | 20.6 s |
| Windows | Depth | 7.5 s | 5.9 s | 5.4 s |
| Windows | Caption | 61.1 s | 13.5 s | 6.6 s |
| Windows | Video | 946.8 s | 120.2 s | 119.3 s |
| Windows | Music | 1517.5 s | 28.1 s | 26.1 s |
| Mac mini | Text to image | 513.0 s | 28.5 s | 26.1 s |
| Mac mini | Depth | 22.4 s | 4.9 s | 6.4 s |
| Mac mini | Caption | 47.8 s | 10.4 s | 10.9 s |
| Mac mini | Video | 779.8 s | 252.8 s | 252.8 s |
| Mac mini | Music | 1156.7 s | 13.4 s | 21.5 s |
| Strix Halo | Depth | 8.9 s | 7.4 s | 4.4 s |
| Strix Halo | Caption | 33.0 s | 7.4 s | 8.4 s |

Each first run includes downloading the model. The next two runs reopen Chrome in the same browser profile and use the saved workflow and then a new workflow. Times measure Run on device to preview. The machines shared a connection. These observations do not compare Python with JavaScript.

The first downloads for depth and captioning were about 27 MB and 260 MB. Image, video and music used 3.30 GB, 5.34 GB and 10.61 GB respectively. Completing all five in the same profile can require about 19.5 GB of model traffic plus browser overhead.

The Mac needed a retry of the hosted file check. Its first saved depth attempt also hit the 45-second page load timeout before any model transfer. The retry used the same profile and passed. The Mac video container bytes differed across runs. Decoding all six videos with `ffmpeg -v error -i result.mp4 -map 0:v -f hash -hash sha256 -` produced a stable frame digest per machine. Image, depth, caption and WAV files were identical across the three runs on each machine. Audio checks included two non-silent channels, finite samples, 48 kHz stereo and five seconds of playback.

The local report embeds the actual downloads and has no external requests. Run `node output/invite-1/build-report.mjs` and `node output/invite-1/check-report.mjs` in the QA workspace. Offline browser checks verify all machine tabs, decoded images, video and audio playback at 360 and 1320 px. Visual inspection included the launcher, unavailable task reviews, report, and first, middle and last frames of both videos. The red boat appeared with a motor instead of a sail. On listening, both short music examples sounded instrumental despite a vocal prompt. Treat the samples as execution evidence. Prompt adherence varies.

### Before inviting anyone

Keep the owner edition private. The previous host's interactive login was never tested and is no longer a release step. Confirm the chosen host and its access policy before deploying. Verify the artifact digest, headers, caching, direct routes and actual generation on that host before considering invitations.
