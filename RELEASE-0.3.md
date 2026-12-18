# MoDiff Web 0.3 preview

This is a local review build. Open [Studio](http://127.0.0.1:4750/app/) and choose **Quick start**. Nothing downloads from a model repository until you confirm a tool. For a first try without a large GPU download, use **Try a depth map** with the included photograph.

## What changed

- Select a prompt node to review its positive prompt in the browser generator. Select a Media Input to insert the current picture or open a session PNG in **Tools**. You choose where each result goes.
- Try a 512-pixel draft, switch to 768 or leave the default at 1024. Each uses four Bonsai steps. Check GPU support before downloading. A lost GPU leaves the last successful image and workflow in place.
- Remove a background and save the transparent cutout or grayscale mask. Find common objects, or crop close to one handwritten line and review its text. These three tools run on the CPU alongside captioning, depth, prompt suggestions and transcription.
- Check storage under **Models**. Remove the selected tool’s cached data, including an interrupted download, without deleting saved images or workflows.

## Limits worth knowing

Browser generation and 2× upscaling need a compatible hardware WebGPU adapter. Budget roughly 3.9 GB and 4.4 GB for their first downloads. Smaller images use the same weights. Performance and model outputs vary across devices. Inspect fine edges, labels, words and spacing. Review suggestions before applying them.

On Linux Strix Halo, editing and all seven CPU tools were tested in Firefox and Chrome Stable. Choose **Browse CPU tools** from Playground to continue without losing your prompt. GPU generation and upscaling remain unqualified on this host. The preview checks for [two configurations linked to graphics resets](STRIX-HALO.md). Keep default browser graphics settings.

The editor uses MoDiff’s workflow format. Run the graph in the installed application. **Export draft** carries the graph with JSON or embeds it in a PNG after review. Save each input separately for relinking. Temporary inputs expire when the page reloads. See the [seven grouped starter limits](VERIFICATION-0.2.md#desktop-client-regression-checks).

## Release sequence

1. Review the local build, [test record](VERIFICATION.md), pinned licenses and notices. Keep the web edition and desktop package on independent release schedules.
2. With publishing approval, deploy only the tested `dist/` tree to a private HTTPS preview with the site headers and no hosted inference. Verify cold-cache downloads, cancellation, device loss recovery, offline editing, keyboard access, mobile widths and both import formats on that origin. Check storage quota and privacy copy before inviting testers.
3. Invite a small desktop-browser beta. Offer GPU tools as a preview on verified configurations. Keep CPU tools and editing available independently. Hold any Linux GPU support announcement until a stock sandboxed browser, a healthy driver and repeated model runs have all passed.
4. With explicit DNS and release approval, use a single dedicated origin at `modiff.sourav-das.in`. Link to it from the project pages. A different hostname has a different model cache and Library. Retain the previous static artifact for rollback and never clear a user's storage during deployment.

No deployment, DNS or public repository change is part of this preview.
