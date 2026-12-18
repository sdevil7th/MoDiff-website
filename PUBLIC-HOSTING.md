# Publishing MoDiff Web

[Netlify](https://modiff.sourav-das.in/app/) and [Hugging Face Spaces](https://huggingface.co/spaces/sourav-das/MoDiff) serve the five-workflow edition. The full-tab Space URL is [sourav-das-modiff.static.hf.space](https://sourav-das-modiff.static.hf.space/).

The private GitHub repository contains both editions. Only the verified `invite` build goes to the public hosts. This historical build name selects the five browser workflows and excludes the Qwen image-editing integrations. Netlify serves static files without the old authentication function. The beta keeps its noindex preference, which does not restrict access.

## User data and downloads

The app downloads model files after confirmation. [Optional Hub access](HUGGING-FACE-ACCESS.md) applies only to gated repositories. Never put a token in a build, Space variable or URL. Model files, drafts and the Library are local to the browser. Embedding can introduce an additional storage partition. Export work before switching sites or profiles.

Both hosts serve the same numbered pieces and hash list for the compressed CPU runtime. Each part has a 40-second deadline and two retries. The worker verifies the final decompressed digest independently. Custom HTTP headers on Netlify enforce the page and Studio policies separately. Static Spaces use early HTML policies and browser checks for the Hub wrapper and nested Studio. Open the Space in its own tab if ancestor verification or embedded storage is unavailable. Token entry works only in a top-level tab.

The CPU worker validates the first numbered piece, then requests up to four remaining pieces concurrently. It saves only the complete verified gzip in a separate origin-local cache and verifies the decompressed digest again on reuse. A damaged entry triggers a new download. After a cold video or music run starts denoising, the worker can fetch the pinned decoder ranges while the GPU works. These in-flight bytes are temporary until the library loads them. Closing the tab before that point can require another transfer. Partial and cached models keep the normal recovery path.

**Fast video preview** applies to a single review. It uses the pinned Wan transformer's first-block cache, which can change motion or detail. The standard path stays selected for new runs and restored drafts. Both modes keep the same model download and 30-step schedule. See the [Linux checks](STRIX-HALO.md) before testing a browser that does not expose hardware WebGPU.

Static Spaces redirects larger binary files to its CDN. Only the Space package adds `https://*.cdn.hf.co` to its image policies and Studio catalog connections. Catalog files are checked against their packaged sizes and hashes before decompression. The runtime manifest stays on the original host. Numbered pieces and catalog files can follow anonymous redirects to the CDN on the Space. The audit checks the final bytes and recognizes only the reviewed Space creator and social preview additions to HTML.

The Space host serves its own `robots.txt` with `Allow: /`. The live audit reports this exact override separately. The app pages keep their `noindex` tags. The public Hub listing is discoverable. Netlify serves the packaged crawler rules.

## Before a release

Use Node 24 and sandboxed Chrome. Use a fresh output directory for each candidate. Verify the same manifest on all test machines.

```sh
npm ci --ignore-scripts
npm run verify:invite
node scripts/release.mjs --out output/candidate.json
node scripts/public-package.mjs output/candidate.json output/production
node tests/public-package.mjs output/candidate.json output/production
node tests/wasm-runtime-browser.mjs
node tests/hub-browser.mjs
node tests/space-frame.mjs
node tests/space-cdn.mjs
```

Copy the audited dist, output/production, receipt and matching source to disposable test directories on each machine. Install dependencies there with the same command. Use a non-sensitive 256 × 256 PNG in output/upscale/input.png. This example prepares the input from a packaged gallery picture.

```sh
node --input-type=module -e "import {mkdirSync} from 'node:fs';import sharp from 'sharp';mkdirSync('output/upscale',{recursive:true});await sharp('dist/gallery/pine-lake.webp').resize(256,256).png().toFile('output/upscale/input.png')"
node scripts/release.mjs --check output/candidate.json
node tests/public-rehearsal.mjs --live
```

The rehearsal serves Netlify on 127.0.0.1 port 4962 and the Space on 4963. It runs depth and captioning twice, with interruptions, and checks the launcher, model controls, draft restoration, public downloads, simulated gated responses, framing and GPU readiness. On supported Windows and Mac test machines add `--image` to generate two images with one model download of roughly 3.3 GB. Music and video stop at review. On the Evo X2 the GPU paths check the unavailable state without forcing graphics features. Use [the separate media tests](DEVELOPMENT.md) to qualify changes to those pipelines.

To retest a new build against the existing isolated image profile, use `--cached-image` in place of `--image`. This reopens the saved workflow and checks for zero additional weight downloads.

## Publish the audited directories

Verify the target accounts. Netlify CLI needs access to the MoDiff Web project. The Hugging Face CLI needs write access to the personal Space. A push to GitHub does not publish the production site.

```sh
netlify status
hf auth whoami
node tests/public-package.mjs output/candidate.json output/production
netlify deploy --site modiff-web-beta --no-build --dir output/production/netlify
```

Check the public draft with `node tests/public-live.mjs DEPLOY_ID --all` using the 24-character deployment ID. Promote that checked deploy in Netlify. Confirm the custom domain and HTTPS. Keep the prior verified deploy available for rollback. Restoring the old protected build reinstates its login.

Use the existing [Static Space](https://huggingface.co/docs/hub/en/spaces-sdks-static). It serves the directory containing index.html without a compute server. The Space repository is public, including its history. Upload only files in output/production/space, including its README. Review the previous revision and remove obsolete generated files in the same commit. Preserve Git LFS attributes. Never upload the project root, the owner build, credentials or the sibling QA server and manifest. Check the resulting revision, visibility, host and runtime status. For rollback restore the previous verified public revision or make the Space private.

## Signed-out checks

```sh
node tests/public-live.mjs netlify --all
node tests/public-live.mjs space --all
node tests/public-browser.mjs netlify --live
node tests/public-browser.mjs space --live
node tests/public-browser.mjs hub --live
```

The HTTP tests compare served files against the local release, including the runtime hash. Investigate differences before accepting a deployment. Chrome checks use new contexts with no saved login. With `--live` each downloads the depth model, checks the output, reruns with cached weights and compares the result. Without that flag they only check app and editor readiness. The manual GitHub workflow uses the latter mode and no site secret.

## Five live Studio workflows

Use a separate disposable working copy for each origin on each machine. Each copy needs the same audited build, production manifest and sample PNG described above. The profiles and receipts use common relative paths. Keep each profile for both runs of its workflow. The commands below target the full-page Space. Repeat with `netlify` in place of `space` in the other copy. The embedded Hub check above is a separate test.

On all machines, run depth and captioning. Each second command reopens Chrome and uses the saved workflow.

```sh
node tests/device-check.mjs --public=space
node tests/choose-run-live.mjs --public=space --live --task=depth
node tests/choose-run-live.mjs --public=space --live --task=depth --cached
node tests/choose-run-live.mjs --public=space --live --task=caption
node tests/choose-run-live.mjs --public=space --live --task=caption --cached
```

On the supported Windows and macOS machines, allow about 20 GB of model traffic per origin for all five workflows. Check free space for browser storage and temporary files. Run one GPU workflow at a time. The media checks below validate the pinned revisions, transfer counts, saved selections and exported MP4 and WAV files against their receipts.

```sh
node tests/device-check.mjs --public=space --compute
node tests/media-live.mjs --public=space --live --task=wan
node tests/media-live.mjs --public=space --live --task=wan --cached
node tests/media-live.mjs --public=space --live --task=wan --cached --fast-preview
node tests/public-media-check.mjs . space wan
node tests/media-live.mjs --public=space --live --task=ace
node tests/media-live.mjs --public=space --live --task=ace --cached
node tests/public-media-check.mjs . space ace
node tests/choose-run-live.mjs --public=space --live --task=generate
node tests/choose-run-live.mjs --public=space --live --task=generate --cached
```

On the Evo X2 with no hardware WebGPU adapter, verify the unavailable state instead. These checks must stop before any weight download. Record all three as unavailable and omit cached timings.

```sh
node tests/choose-run-live.mjs --public=space --live --task=blocked
node tests/media-live.mjs --public=space --live --task=wan --blocked
node tests/public-media-check.mjs . space wan
node tests/media-live.mjs --public=space --live --task=ace --blocked
node tests/public-media-check.mjs . space ace
```

On the Space, the live tests allow the host's exact crawler policy override. They exclude single redirects from packaged binaries to the Hugging Face CDN when measuring model traffic. Model requests still count on that CDN. Inspect both the weight byte count and the generated result. A cached run can still make metadata requests. Preserve the receipts, screenshots and samples locally. Keep browser profiles out of reports and source control.
