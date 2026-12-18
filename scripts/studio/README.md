# Studio browser editor

The site uses the real MoDiff-client launcher, Guide, workflow stores, node catalog, template browser, editor, validation and share serializer. The website runs model tools separately. The editor never connects to a desktop service. See [the user flow](../../README.md) for the difference between Generate and Run.

## Building a matched pair

`node scripts/studio.mjs` checks the backend and client pins in [snapshot.json](snapshot.json). [client-build.mjs](client-build.mjs) verifies the client Git tree and extracts its archive in the ignored `.studio-build` directory. No dirty checkout or installation settings are copied. A clean standalone build fetches the same public commits. Offline preparation requires the Git objects, gallery data and npm cache to be present before setting `HF_HUB_OFFLINE=1`.

The client pin predates the new authoring module. [websiteAuthoring.ts](websiteAuthoring.ts) is the website's source mirror of `MoDiff-client/src/studio/websiteAuthoring.ts`. If the sibling file exists, a mismatch after line-ending normalization stops the build. Once a published client pin contains the reviewed module, use that revision and retire the mirror. The desktop entry point never imports the bridge.

The isolated build adds a single entry-point import and directs the client's JSON and socket constructors to [the offline transport](offline.js). Each transformation requires exactly one match. A change to the paired client requires reviewing these calls, the build pin, dependency lock and shipped notices. Native window networking functions remain intact. The frame also remaps recognized media previews locally and intercepts certain desktop-only controls. Its content security policy restricts connections to the site. Some dormant controls and template operations require desktop. Keep the site on a dedicated trusted origin.

## Browser model selection

The website build adds [browser controls](browser-controls.mjs) and [desktop adaptations](desktop-controls.mjs) to the pinned client. The [starter reader](websiteRun.ts) checks native groups, roles, task, fixed parameters, typed edges and input ownership against the [captured starters](../../STUDIO-COVERAGE.md). Browser choices are keyed locally by task and model node and stay out of desktop model fields. Selection applies supported settings through native transactions. Undo can restore incompatible settings and disable Run.

Both editions retain all 56 desktop starters. The invite edition supports five browser workflows. The owner edition adds single-image and two-reference instruction editing. The [build setting](../edition.mjs) is compiled into the editor alongside the shared contract and participates in the client cache key. The launcher, model picker and graph reader all check the same task list. An imported or restored editing workflow remains editable and exportable for desktop in the invite edition. Stored choices cannot enable a browser run for an excluded task. Run the two builds sequentially because they use the same isolated client and asset directories.

The host uses [StudioRun](../../src/StudioRun.tsx) and the [shared contract](../../src/browserRunContract.ts). A trusted frame can request inventory or review. At confirmation the host checks the tab, draft token, task and source files again. A local worker returns PNG, text, MP4 or WAV. The editor attaches a result only to the matching draft. If that draft changed, download the result before closing the review.

- **Image generation, depth and captioning** reuse the standalone tools. Bonsai uses four steps and a supported square size. Depth and captioning use a session PNG. New caption drafts have a typed Media Input wired to the caption node. Earlier two-node drafts remain unchanged and require starting a new caption workflow for browser inference.
- **Video, music and both image edits** use the [media review](../../src/MediaReview.tsx) and [worker](../../src/media/media.worker.ts). Selection sets 30 steps for Wan and eight for music and editing. The Wan clip dimensions and frame count apply only to the browser, preserving the desktop Helios settings. ACE uses five seconds. Qwen edits use a 512 × 512 result and require explicit research license acceptance on an approved origin. Clear both temporary references before sharing a two-image edit.

**Downloaded** uses storage for the current site and browser profile. A hardware check is separate. The [media cache](../../src/media/cache.ts) tracks weight ranges from a completed run. New prompts can fetch more data. Review coverage again after a model or Diffusers.js pin changes.

## Authoring contract

- The trusted same-origin editor frame installs `modiffAuthoring` version 1. The host checks the frame source and origin before reacting to notifications. `ready()` requires a settled canvas, registered image loader and usable Guide. No workflow passes through postMessage.
- `inspect()` returns the active tab, a review token and editable, unconnected prompt and image choices. `readPrompt` verifies the reviewed draft. Hidden, disabled, wired and nested fields are excluded. The host prefers one selected source and asks when ambiguous.
- `addPng` accepts a PNG up to 16 MiB and 16 megapixels. The scoped upload store holds up to 16 previews in RAM. A fresh Guide opens in its own tab. Existing inputs use the native edit command and Undo. The bridge rechecks the current tab and graph across asynchronous work. Only a fresh Guide tolerates a catalog refresh of the old form.
- `exportWorkflow` uses the native share builder with a null API graph. It excludes temporary browser sources from the copy. Mixed ordered references or unresolved nested media stop export to prevent silent data loss. `exportPng` uses the existing PNG package encoder after explicit metadata consent. A PNG carrying another draft is rejected. Relink files on desktop.
- Workflows and recovery drafts use local storage. Saved images use a separate IndexedDB Library. Model caches, session previews and saved documents have independent lifetimes. Use trusted workflows only. There is no extension approval or remote execution path.

## Website selection actions

The isolated build adds [WebsiteSelection](WebsiteSelection.tsx) to the archived selection toolbar and exports its existing choice resolver inside that copy. TypeScript checks the patched client before Vite bundles it. The desktop sources and their entry point stay unchanged.

Only a single eligible selected node gets an action. The frame sends an intent, node ID and draft token to its own origin. The host verifies the frame, origin, active page, current token and selection. Prompt copying and target insertion use the existing review dialogs. An occupied input resolves its PNG from the in-memory transport only. After decoding, the host checks the same draft and file again. Saved paths, multiple files and expired previews cannot retrieve files from the local computer. No message starts a model or executes a graph.

## Metadata and verification

Private hosting must protect the Studio catalog files under `/studio/*.bin`. The editor sends the site session cookie only to its own origin for these requests and rejects redirects. Serve the original gzip bytes so Studio can decompress them. External model downloads omit credentials. The Studio browser test checks that a signed-out request fails and that the session cookie lets the editor load its catalog.

The compressed snapshots contain authoring metadata. The optional `node scripts/studio/capture.mjs` runs against an isolated backend archive and a matching client gallery manifest. Review hashes and decompressed contents, including upstream licenses and the absence of credentials and private paths, before changing the pins. [normalize.mjs](normalize.mjs) repairs a single mislabeled model output on the pinned caption starter after digest verification. It leaves the required model picker and the recorded snapshot intact.

`npm run verify` checks the static bundle, [all captured task starters](../../tests/starters.mjs) and browser behavior. The starter check uses native client stores with a simulated local upload. It verifies the exact task set for the built edition, 32 image inputs with Undo and seven grouped starters that refuse to export an unresolved temporary reference after replacement. Live inference is a separate opt-in. See the [browser verification record](../../STUDIO-BETA8.md) and [earlier desktop checks](../../VERIFICATION.md). The standalone build supplies eight verified gallery assets and placeholders. A matched checkout with approved assets can supply 198 local previews. Generated media stays outside Git.
