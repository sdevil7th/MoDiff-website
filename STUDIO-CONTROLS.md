# Studio control audit

The website compiles an isolated copy of MoDiff Client at `ac6abb6194ce08749a747d53bdd8d7a7abaa9e6b`. The desktop checkout and backend stay unchanged. This audit covers authoring, navigation, file handling, desktop actions and the paths into run review. Actual generation, cache completeness and sign-in require separate evidence.

## Beta.8 controls

**New → Runs in browser** lists five starters in the [invite build](INVITE.md) and seven in the owner build. The two image edit rows below require the owner build. **Choose model** filters browser-compatible models by task. **Downloaded** uses model storage for this origin and browser profile. **Run** opens a review. Selecting **Run on device** confirms the inputs and any weight transfer. A device or license check can block a listed task. See [the full starter table](STUDIO-COVERAGE.md) for limits and [the browser verification record](STUDIO-BETA8.md) for machine checks.

| Starter | Controls and result |
| --- | --- |
| Text to image | Prompt, square size and seed. Selection sets four steps. Download PNG. |
| Depth estimation | Choose a PNG in Media Input. Download a relative depth map as PNG. |
| Image to text | Choose a PNG, ask a question and set 1–256 new tokens. The answer appears on the caption node. Download TXT. |
| Text to video | Prompt, optional negative prompt and seed. The browser preset produces a silent 17-frame MP4 and preserves desktop frame settings. |
| Text to audio | Music prompt, optional lyrics and seed. Download a five-second stereo WAV. |
| Edit image | Choose one PNG and enter an instruction and seed. Review the image and accept the research license. Download a 512 × 512 PNG. |
| Multi-image reference edit | Choose two PNGs together. Review Picture 1 and Picture 2, use **Swap order** as needed and give an instruction and seed. The same license and output size apply. Choose **Clear references** before exporting the draft. |

Save your work and refresh tabs left open from earlier betas. The interim beta.6 added captioning to the two beta.5 tasks. Beta.7 added video, music and the two image edits. For a saved eight-step video draft, reselect Wan to use the beta.8 preset. Older two-node caption drafts have no image source. Studio leaves them intact. Create a new **Image to text** workflow to get the wired Media Input. Reopen source PNGs after reloading. Download results before closing the tab.

The implementation above is separate from the historical browser evidence below. The [starter checks](tests/starters.mjs), [picker tests](tests/choose-run.mjs) and [media tests](tests/media-live.mjs) cover different parts of the flow. Only a live model run can establish that a device returned an output.

## What was wrong before beta.5

In the previous private build, **New → Text to image → Models** opened the desktop installer with 153 supported profiles, an empty local inventory and **Add HF token**. The web transport deliberately returned empty desktop indexes. **Graph Fix** also suggested reconnecting the desktop backend on a freshly created graph. The launcher’s downloaded filter checked the same desktop inventory. Authoring and Playground checks could pass without proving that any Studio control led to browser inference.

The web build adapts the archived UI in [desktop-controls.mjs](scripts/studio/desktop-controls.mjs) and [WebsiteTools.tsx](scripts/studio/WebsiteTools.tsx). Each source replacement must match exactly once. [BrowserControls.tsx](scripts/studio/BrowserControls.tsx) handles the picker and Run for recognized graphs. [offline.js](scripts/studio/offline.js) handles local documents, temporary media, template restrictions and keyboard dispatch. Open Models, Library and Export use same-origin frame messages. The host checks the sender. No desktop connection, installer, token prompt or shared Block store is required.

## Beta.5 controls and evidence

“Browser” means Playwright interacted with a production build. “Read” means a source-path inspection only. Some rows combine both where a rarely used branch was inspected separately.

| Surface | Website behavior | Verification |
| --- | --- | --- |
| New and embedded task list | **Runs in browser** shows text to image on WebGPU and depth estimation on CPU. Other cards say they run on desktop. Browser models opens Models and returning preserves the filtered launcher. Choose a task reopens a dismissed launcher. | Browser, including search and both supported starters |
| New, Save and Workflow library | Native canvas tabs and local My workflows remain. Drafts and saved workflows use the existing document transport. Examples opens template previews. | Browser saved and reopened an edited prompt, created a new tab, opened Examples, renamed and duplicated a document, edited the copy independently, cancelled and confirmed deletion and verified the survivor after reload |
| Export and Import | Export draft opens the website review and native share download. Workflow JSON downloads the raw authoring graph. Import accepts the share JSON. Service, API and desktop output packages stay disabled. | Browser downloaded both JSON forms and imported the share through a real file chooser. Read desktop guards |
| Choose model, Downloaded and Run | Browser inventory belongs to this site and browser profile. Use a recognized starter, select a browser model and review before downloading. Other workflows remain editable. | Browser opened the depth review and checked the image-to-image desktop boundary. See [the live tests](STUDIO-BETA.md) for cached runs and model output |
| Ctrl/⌘ Enter and command palette | Both reach the same Run button. The palette also uses Stop, Library, Setup, Export and native guide and template actions. A disabled action explains what is missing. Desktop history commands are omitted. | Browser checked Ctrl+K, Ctrl+Enter, Meta+Enter, Run, idle Stop, Library and review cancellation with Playwright keyboard events |
| Auto, Custom and resources | Memory policy remains a desktop draft setting. Workflow resources describes the browser device path. The CPU/RAM monitor and reconnect button are removed. | Browser toggled the policy both ways and opened resources |
| Graph Fix, validation and inspector | Disconnection alone no longer suggests a graph repair. The desktop run blocker is preserved. Desktop status and diagnostics are labeled. Structural repair logic stays native. | Browser checked Graph Fix disabled on a fresh text-to-image starter, focused Model Setup, read Run details and opened node help. Read structural fix and detailed error paths |
| Queue, Setup, Compatibility and Run as app | Explain single-run behavior, browser models, desktop resource planning and desktop export. They open Library, Models or Export as appropriate. | Browser opened all four panels and followed Library and Models links. Read Run as app export |
| Settings and guide | Connection style remains editable. Tasks describes the browser session. The guide identifies itself as the desktop reference. | Browser changed Curve to Step, checked Tasks and opened the guide. Read reset and language actions |
| Toolbar, left rail and compact menu | Models and Gallery use browser Models and Library. The left Gallery opens browser images and a PNG importer. | Browser followed toolbar, side panel and palette routes. Compact menu checked at 390 and 320 CSS pixels |
| Templates | Search, categories and details stay available. The desktop-only preview banner and intercepted Open workflow explain the limit. Desktop setup, install, preflight and low-memory actions are omitted. | Browser opened details, checked installation absent, tried Open workflow and preserved the canvas. Read terms and video guards |
| Media input | Choose PNG and the drop area use the native editor upload path for temporary browser PNGs. Browser images can start a new three-node workflow. Desktop audio/video and source editing are unavailable. | Browser imported, removed and replaced a PNG, then used a PNG on a depth starter. Read drag/drop, invalid formats and source editor guards |
| Node library, node menu and selection toolbar | Native graph editing remains. Desktop cache release, recompute, partial run and disconnected catalog retry are omitted. Attention probes and encoded-reference reads require desktop. | Browser checked node menu, selection toolbar and disabled device check. Read cache and reference paths |
| Blocks and extensions | Keep changes in a workflow. Shared definitions, Hub import, reusable Block creation and Python activation require desktop. | Browser checked Saved Blocks guidance, disabled Create Block and Custom dialog. Read legacy/V2 save dialogs, route changes and existing Block editing |

## Reproduce the control checks

Use a built website in `dist`. Each command starts a loopback Vite preview and a new sandboxed Chrome profile. All three tests block model downloads. The second test uses port 4989, so run the commands in sequence.

```sh
node tests/studio-controls.mjs
node tests/studio-file-roundtrip.mjs
node tests/studio-documents.mjs
```

The first test failed against the original distribution on its missing browser capability label. During development, the Models round trip also caught a hidden iframe dismissing the launcher. The fix preserves the launcher when the host hides Studio.

For beta.5, all three tests passed in Chrome on Windows, macOS and Linux on distribution SHA-256 `adf509f6317aa4d5ce375eaecf4a3213bde278651dc790f147a220af2b2991bc`. The tests report the hash of the actual tree at the end. No models were downloaded during these checks.

The controls test writes local screenshots under `output/playwright/studio-controls-*.png`. The launcher, pre-selection text-to-image graph, PNG graph and compact toolbar were visually reviewed. Phone-size viewports were simulated in Chrome. This audit does not qualify a physical phone, all possible imported graphs or every model-specific editor. Review separate machine and generation results before inviting testers.
