# Studio in MoDiff Web 0.4.0-beta.5

> **Historical record for beta.5.** The controls, two supported starters and test results below apply to that build. See [all 56 starters](STUDIO-COVERAGE.md) and the [browser verification record](STUDIO-BETA8.md) for the newer design and machine checks.

This build adds model selection, review, Run, Stop and PNG results to two of the 56 starters. The [control audit](STUDIO-CONTROLS.md) separates exercised controls from source inspection. The [implementation notes](scripts/studio/README.md) explain how the browser checks an existing MoDiff workflow.

## Run a starter

Open [Studio](https://modiff-web-beta.jovialkayak512.chatgpt.site/app/) with the owner's account. In an already open tab, save and refresh once to load beta.5. Open **New** and check **Runs in browser**.

| Task | Model | Inputs | Output |
| --- | --- | --- | --- |
| Text to image | Bonsai Image 2-bit on hardware WebGPU | Positive prompt, 512, 768 or 1024 square pixels, seed, four steps | Generated PNG |
| Depth estimation | Depth Anything V2 Small on CPU | One PNG up to 16 MiB and 16 megapixels | Relative depth PNG with the input dimensions |

Use **Choose model → Browser compatible** on first use or **Downloaded** after caching. Choose **Run**, review the inputs and select **Run on device**. The result appears in **Preview**. Download it before ending the session. Use **Save** to keep the workflow. After restarting the browser, choose **Open saved workflow → My workflows** and reopen the source PNG for depth.

The picker reads the same local storage as Models and Playground. Downloads are scoped to this origin and browser profile. It cannot scan the desktop Hugging Face cache, another browser, a different profile or a localhost preview. Browser model selection is local to the model node. Recheck downloaded status after clearing storage or moving to a new profile. With a complete download, GPU kernels and network checks may still be needed.

Bonsai selection sets four steps and normalizes unsupported dimensions. These native settings can be undone. Model files, temporary media, the browser model choice and generated output are separate from the portable desktop workflow. When importing, select a desktop model and relink source files. Use desktop MoDiff for other starters, changed wiring, adapters, advanced settings, shared Blocks and full execution. A saved draft does not grant consent to run anything.

## Private beta results on 17 December 2026

Only the owner has access. No invitations were sent. The real owner sign-in and sign-out test is pending by request. Signed-out checks, a local sign-in rehearsal and service-authorized private runs cover different parts of the flow.

The distribution SHA-256 is `adf509f6317aa4d5ce375eaecf4a3213bde278651dc790f147a220af2b2991bc`. The tests used stock sandboxed Chrome 159.0.8154.60 on Windows and 159.0.8154.107 on macOS and Linux. Each time measures one **Run on device** click to the result appearing in the review. A cold run includes the download. Machines shared the network, so these figures describe the test sessions and do not rank hardware or compare Python and JavaScript runtimes.

| Machine | Studio task | Cold | Reopen saved | New draft with cache | Cold weights | Cached weights, saved / new |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Windows RTX 4080 | Depth estimation | 23.3 s | 9.0 s | 4.0 s | 27.3 MB | 0 B / 0 B |
| Windows RTX 4080 | Text to image | 544.5 s | 16.7 s | 17.2 s | 3299.6 MB | 0 B / 0 B |
| Mac mini | Depth estimation | 10.4 s | 3.4 s | 3.8 s | 27.3 MB | 0 B / 0 B |
| Mac mini | Text to image | 556.9 s | 29.0 s | 27.3 s | 3299.6 MB | 0 B / 0 B |
| Strix Halo, Ubuntu | Depth estimation | 23.1 s | 9.4 s | 7.9 s | 27.3 MB | 0 B / 0 B |

The image test used a red sailboat prompt, 512 × 512, seed 821 and four steps. Depth used the same 256 × 256 source PNG on every machine. Each row compares the decoded pixels and downloaded PNG hashes across all three runs on that machine. All matched within each row. Results can differ across devices. Input images are temporary, so the depth test reselected the PNG after restart.

Beta.4 recognized Bonsai but fetched some weights again on restart. Beta.5 retries transient local range reads. Neither cached run transferred model data. Bonsai still issued 18 HEAD requests on each Windows run and 16 then 18 on Mac. Depth made no external requests on either cached run. These are connected tests. A complete download does not promise offline operation.

Strix Halo offered no hardware WebGPU adapter with Chrome defaults. Text to image displayed the reason, disabled model selection and Run, and made zero model requests. No experimental flags or GPU compute were used there. CPU depth worked through the same Studio controls.

### Other checks

- Windows passed lint, 57 unit and contract tests, the production build, 56 starter checks, 31 image input checks with Undo, seven guarded nested exports and twelve browser suites. The additional file and document tests passed on all three machines alongside the control and chooser suites. The beta.3 upgrade and rollback preserved the saved prompt, Library image and prompts.
- All three machines verified the 391 served file hashes, expected headers, denied guest requests, missing routes, sign-in return paths, framing restrictions and a saved Studio prompt. The separate packaged Worker test checked GET and HEAD, aliases, missing files and disallowed methods. The live tests used service access only for this private origin. No user login was automated.
- Each Chrome machine completed a depth Stop and retry. A separate Playground download appeared in Studio, yielded identical pixels, then disappeared from Downloaded after removal in Models. The preview survived removal. The image runs checked parameter Undo and Redo. The cold tests blocked model traffic before consent.
- Windows Edge 159.0.4402.55 also passed the targeted hosting check, framing, Studio save and depth from empty and cached profiles (14.6 and 11.5 seconds). The two desktop import runs produced matching resize outputs. The live GPU checks in Studio covered 512 × 512 only.

## Verification procedure

The desktop source and backend are unchanged. The website compiles the pinned client in its isolated build directory. Run from the website checkout using Node 24 and Chrome. Reuse the [hosting procedure](PRIVATE-HOSTING.md) for the private Worker, credentials, sessions and aliases. Retain the previous beta.3 release for rollback.

```sh
npm run verify
node tests/studio-file-roundtrip.mjs
node tests/studio-documents.mjs
node scripts/release.mjs --out output/studio-beta5/final.json
node scripts/site-worker.mjs dist output/studio-beta5/final.json output/studio-beta5/final.mjs
node tests/site-worker.mjs output/studio-beta5/final.mjs output/studio-beta5/final.json
node tests/owner-session.mjs --rehearse output/studio-beta5/final.mjs
node tests/private-frame.mjs
node tests/beta-rollback.mjs output/hosted-beta.3/unpacked dist
```

Use fresh output names for the write-once bundle and receipt. Verify the exact deployed Worker copy against the same receipt. Stage the identical static tree, tests, release checker, headers, pinned protocols and a nonuniform 256 × 256 test PNG in isolated QA directories. The fixture path is `output/upscale/input.png`. Keep these directories outside the deployment. On each Chrome machine run the following.

```sh
node scripts/release.mjs --check output/studio-beta5/final.json
node tests/beta-rollback.mjs ../https-headers-b3/dist dist
node tests/studio-controls.mjs
node tests/choose-run.mjs
node tests/studio-file-roundtrip.mjs
node tests/studio-documents.mjs
node tests/private-login.mjs https://modiff-web-beta.jovialkayak512.chatgpt.site
node tests/private-run.mjs preflight framing studio
```

The rollback directory name above is for the machine copies of beta.3. Windows used the previous unpacked release. Pass service access only through the private runner’s standard input. The guest and interactive sign-in tests never receive service credentials.

```sh
# Windows RTX 4080 and Mac mini
node tests/private-run.mjs gpu choose warm depth depthWarm stop shared
node tests/private-run.mjs newWarm newDepthWarm

# Strix Halo, default Chrome settings
node tests/private-run.mjs passive blocked depth depthWarm stop shared
node tests/private-run.mjs newDepthWarm

# Additional Windows checks
node tests/private-run.mjs desktop
# Pending interactive check, run with the owner present
node tests/owner-session.mjs https://modiff-web-beta.jovialkayak512.chatgpt.site
# With PLAYWRIGHT_CHANNEL set to msedge
node tests/private-run.mjs inspect framing studio depth depthWarm
```

The desktop check uses the prior verified Bonsai fixture and the paired application to execute the JSON and PNG resize imports. It does not execute a diffusion pipeline on desktop. For local live checks without service access, use `node tests/choose-run-live.mjs --live --task=depth`, repeat with `--cached`, then run a separate `--interrupt` pass. Use `--task=generate` only on a qualified GPU. The cold pass downloads several gigabytes. Never use a personal profile.

The cold test starts with empty Cache Storage, IndexedDB and local storage. It checks Downloaded, edits the canvas, clicks Run, confirms, verifies decoded pixels on the canvas and downloads a PNG. It then saves and reloads. The warm test restarts Chrome in that same disposable profile, reopens the saved workflow and selects the model from Downloaded. The third run (`--cached --new-draft`) restarts the browser again. A fresh starter must list the cached model in Downloaded while leaving Run disabled until the user makes a choice.

The Stop test waits for the depth weight request, stops and retries with the retained input. The separate shared-cache test downloads the depth model through Playground, checks Studio output against Playground, removes the model in Models and checks the picker and Preview again.

Store the machine receipts and result PNGs under `output/studio-beta5/{win,mac,strix}/output` and run `node tests/studio-evidence.mjs output/studio-beta5` to cross-check the build IDs, status codes, hashes, cache state, transfers and decoded output. This evidence check is separate from owner sign-in. Never archive profiles or credentials with the site.
