# MoDiff Web 0.4.0-beta.1

This guide describes the original local beta. Visit the [private HTTPS deployment guide](PRIVATE-HOSTING.md) for the current version and [the original test record](VERIFICATION-BETA.md) for local measurements. The following first-session steps also apply to the private build.

## A first session

1. **Explore without a model download.** Open Studio. Use **Quick start → Explore examples** to choose an image. In Playground, crop or rotate it. Try Cancel, then Apply. Save a copy to Library and reopen it. A PNG download gives you a backup outside the browser.
2. **Try an on-device tool.** Choose **Predict depth**, review the download and select **Run on device**. The model is about 27 MB plus about 15 MB of shared runtime. Inspect the result before applying it. The other CPU tools can describe images, suggest prompts, transcribe audio, isolate a subject, detect objects and read text. Check words, labels and edges yourself.
3. **Make an image on a supported GPU.** In Studio, open **Text to image**, write a prompt and choose **Generate → Use Studio prompt**. Review it, begin at 512 px and confirm the model download. Bonsai requires about 3.9 GB. Upscaling is a separate opt-in of about 4.4 GB. Smaller images still need the same model. If WebGPU is unavailable, use **Browse CPU tools** or edit an existing PNG. Keep default browser graphics settings.
4. **Keep working in Studio.** Use **Send to canvas** or **Use in Studio**. Review which image input will change. Undo a replacement or start another workflow. The browser tools operate on the chosen prompt or image. Desktop MoDiff runs the graph.
5. **Continue on desktop.** Download source PNGs separately. In **Export draft**, review the content and download JSON, or explicitly include the workflow in a PNG. Import JSON under **Workflows → Import workflow file**, or the workflow PNG in **Gallery → Import workflow package**. Relink each source and review the graph before running it.
6. **Report a problem.** In **About this beta → Beta feedback**, choose a topic and describe what happened. Use **Review draft** to inspect and edit the text. Copy it or save a TXT file, then send it through the channel where you received the invitation. Leave out personal files, prompts and credentials. Closing the dialog clears the report. The site never submits it.

## What to expect

- Work in one Studio tab per draft. Simultaneous edits in other browser tabs can overwrite each other. The Library, model downloads and workflow drafts belong to a browser profile and origin. A different port or domain has separate storage. Clearing site data or storage pressure may remove it.
- Recent images and temporary Studio inputs can disappear on reload. Save copies before navigating away. A workflow cover does not supply the required source files. Seven [grouped starters](VERIFICATION-0.2.md#desktop-client-regression-checks) block export with temporary nested inputs. Remove those temporary inputs and relink them on desktop.
- Images, prompts and audio are processed locally. The site fetches model files from Hugging Face and its delivery network after confirmation. Requests can reveal network information and the selected model to those hosts. Review embedded prompts, settings and file references before sharing workflow files.
- Editing an already loaded page can work offline. A fresh page load and uncached model data need a connection. A small device check cannot predict whether a larger job will fit in memory. On a device error, save work and use the CPU tools. See [Strix Halo evidence](STRIX-HALO.md) before changing the supported GPU list.

## Freeze and verify

Run from the website root with Node 24 and Chrome. Use an empty output directory for a new candidate. This example uses PowerShell and the Windows tar utility. The optional TLS test uses OpenSSL.

```powershell
npm ci --ignore-scripts
if ($LASTEXITCODE) { throw 'Install failed' }
npm run verify
if ($LASTEXITCODE) { throw 'Verification failed' }
$out = 'output/beta-0.4.0-beta.1'
$zip = "$out/MoDiff-Web-0.4.0-beta.1.zip"
node scripts/release.mjs --out "$out/manifest.json"
if ($LASTEXITCODE) { throw 'Could not freeze manifest' }
tar.exe -acf $zip -C dist .
if ($LASTEXITCODE) { throw 'Packaging failed' }
New-Item -ItemType Directory -Path "$out/unpacked" -ErrorAction Stop
tar.exe -xf $zip -C "$out/unpacked"
if ($LASTEXITCODE) { throw 'Extraction failed' }
node tests/beta-https.mjs "$out/unpacked" "$out/manifest.json"
if ($LASTEXITCODE) { throw 'TLS or content check failed' }
Get-FileHash -Algorithm SHA256 $zip
npm run preview -- --outDir "$out/unpacked" --host 127.0.0.1 --port 4752 --strictPort
```

For an existing candidate, compare `node scripts/release.mjs --check output/beta-0.4.0-beta.1/manifest.json` to the build in `dist/`. Confirm the ZIP hash and rerun the unpacked check before promotion. The auditor checks paths, links, file types, likely credentials, local paths, entry points, notices, version and headers. It complements a review of licenses, assets and the complete file list. A rebuild can change the available Studio previews. Any changed bytes require a fresh manifest and repeat qualification.

## Release sequence

1. **Local review.** Confirm the [machine results](VERIFICATION-BETA.md), license notices and all eight example credits. Keep the ZIP, its manifest, test fixtures, screenshots and logs separate. Only files at the root of the verified site ZIP belong on a web host.
2. **Protected preview after approval.** Use an authenticated HTTPS test origin. Disable automatic publishing and promote the checked ZIP without rebuilding. Configure the host to honor [the bundled header rules](https://docs.netlify.com/manage/routing/headers/). Verify that an anonymous request cannot read the pages or assets. Indexing directives alone offer no access control.
3. **Before invitations.** Test the actual host's TLS, direct URLs, 404 page, worker and WASM MIME types, CSP, framing, storage and consent in fresh profiles. Repeat the three-machine checks with cold downloads, cancellation, retry, desktop handoff and a rollback rehearsal. Block invitations for any unexplained hash change, unexpected transfer, lost work, failed access control, GPU reset or regression on an advertised path. Document the private feedback channel in the invitation.
4. **Small desktop-browser beta.** Start with the tested Windows and Mac GPU paths and the Linux editing and CPU paths. Collect opt-in feedback. Keep Linux GPU work, Safari and mobile hardware outside support claims until tested successfully. Review issues and any fixes against the same tests.
5. **Public launch after a separate decision.** Approve DNS and public access separately. The proposed origin is `https://modiff.sourav-das.in/`. Communicate the storage boundary before any origin change. Review indexing, canonical URLs and launch copy in a newly verified release.

## Rollback

Keep a copy of the last working site and its manifest before changing a host. For a local rollback, extract the previous archive into a separate folder and verify its [build digest](tests/browser-options.mjs) before starting a loopback preview. The 0.3 archive is local only. It predates the beta headers and indexing rules.

For a hosted regression, pause invitations and restore the last verified protected deployment on that origin. If none exists, take the preview offline. Verify access restrictions, headers, direct loads, Library contents and draft recovery before reopening. Preserve user storage. A rollback cannot recover deleted browser data.
