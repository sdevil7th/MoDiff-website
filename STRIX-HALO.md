# Strix Halo browser checks

Use the packaged website in an isolated test directory. Keep code, profile data and media separate from an installed MoDiff workspace. Do not interrupt an active queue or change a desktop session for a browser test.

## What happened

An earlier experimental Chromium 149 run on Radeon 8060S with Mesa 26.0.8 exposed an AMD RDNA 3 hardware adapter. During the model test the Linux kernel logged a graphics ring timeout followed by successful ring recovery. No complete image was verified. This establishes a failure in that configuration. It does not establish whether shader, browser, Vulkan driver or kernel code caused it.

The Playwright Chromium builds could not start under the Ubuntu sandbox policy. Installing signed Chrome Stable solved the startup problem. The host now runs kernel 7.0.0-48 and Mesa 26.2.4. Chrome Stable 159.0.8154.107 saw the Radeon 8060S but returned no WebGPU adapter on Wayland, X11 or headless Chrome. The GPU status page alone cannot establish capability. [Chromium rule 186](https://github.com/chromium/chromium/blob/159.0.8154.107/gpu/config/software_rendering_list.json#L1445-L1474) and [Linux backend selection](https://github.com/chromium/chromium/blob/159.0.8154.107/gpu/command_buffer/service/webgpu_decoder_impl.cc#L1670-L1678) explain this result.

In a separate OpenGL ES experiment, a diagnostic copy requested [compatibility mode](https://developer.chrome.com/blog/new-in-webgpu-146) in the page, worker and runtime. The adapter had empty vendor and architecture fields, no core feature level and no shader-f16. Three small compute checks passed. A 512-pixel Bonsai attempt reached generation and then the kernel logged another graphics ring timeout involving the Chrome GPU process. The ring recovered. Testing stopped without an image. The normal website never requests this adapter mode.

Stock Firefox 161 exposed no WebGPU. An experimental Firefox session passed three small probes but failed during compute pipeline validation. Firefox Snap used a separate Mesa 25.2.8 library. The generic validation message does not identify a shader or explain the Chrome timeout.

## Current support

Use Studio and the seven CPU tools. Keep browser defaults. **Do not repeat the experimental paths on this machine.** Neither the 512-pixel option nor a small compute check established safe generation. Chrome and Firefox both ran the CPU tools. No Linux GPU generation or upscaling result is qualified on this host.

MoDiff checks the adapter in the page, the probe worker and both GPU model workers. It pauses Linux Chromium 149 with AMD RDNA 3, plus desktop Linux Chromium 159 with a compatibility-only adapter reporting AMD or no vendor. This second check is defensive. In normal Chrome the adapter request already returns null. The guards use the limited information browsers expose and cannot distinguish every GPU. A normal core adapter missing only shader-f16 remains eligible for FP32. Test the affected responses with `node tests/gpu-browser.mjs` on the packaged website without running an actual model.

## Check the browser before downloading models

Run `node tests/gpu-adapters.mjs` for a passive check in a fresh sandboxed Chrome profile. On a development machine with a desktop session, `node tests/gpu-adapters.mjs --headed` also checks windowed Chrome. Each command uses a blank loopback page and a dedicated worker. It requests the normal WebGPU feature level with three power preferences. It never creates a GPU device or starts a model. Compare the page and worker separately.

| Result | Meaning for MoDiff |
| --- | --- |
| `webgpu: false` | The browser does not expose the WebGPU API in this context. |
| `null` | The API exists, but the browser returned no adapter for that preference. |
| `request failed` | The request threw or was rejected. Inspect the browser before retrying. |
| `fallback: true` | The browser offered a fallback adapter. MoDiff requires hardware. |
| `fallback: false` | An adapter is visible. Check the reset guards and compute separately. |

On the Evo X2, stock headless Chrome 159.0.8154.107 returned `null` for all six requests. Changing the power hint alone cannot enable generation. Both pinned Diffusers.js and Kernels use `high-performance`. The [159.0.8154.112 interop rule](https://github.com/chromium/chromium/blob/159.0.8154.112/gpu/config/software_rendering_list.json#L1445-L1474) still lists only qualifying Intel and NVIDIA devices as exceptions. [Firefox 161 release preferences](https://github.com/mozilla-firefox/firefox/blob/FIREFOX_161_0_RELEASE/modules/libpref/init/StaticPrefList.yaml#L5815-L5829) leave the API off by default on Linux. These browser checks do not establish a ROCm fault.

The [official Firefox Nightly 164.0a1 build 20261218095847](https://archive.mozilla.org/pub/firefox/nightly/2026/12/2026-12-18-09-58-47-mozilla-central/) was checked separately after verifying Mozilla's SHA-512 checksum and detached signature. In a fresh headless profile, a blank secure loopback page and its dedicated worker both exposed `navigator.gpu`. A single default `requestAdapter()` call in each returned `null`. Firefox logged a user namespace permission denial and a software compositor warning during startup. The cause of the missing adapter remains unclear. This check used no graphics or security overrides, requested no device and ran no compute. Windowed Nightly remains untested.

Use **Models → Check device** again after a supported browser or driver update. In Studio, **Depth estimation** and **Image to text** use CPU inference. For other workflows, use **Export draft → Download workflow** to continue in desktop MoDiff. Source media and desktop model selection need to be restored separately.

## Maintenance and recovery

1. Confirm a current maintenance window and pause work on the machine. Ask active owners to save their state. Check queues, logged-in sessions and inhibitors. Check SSH startup before rebooting a remote host. Keep authentication in the operator’s own terminal.
2. Record `uname -r`, `dpkg-query -W mesa-vulkan-drivers` and `journalctl -k -b` around the incident. Preview the Ubuntu transaction with `apt-get -s --no-remove install --only-upgrade mesa-vulkan-drivers`. Review the package list, provenance and free space. A simulation leaves the system untouched.
3. In the approved session, authenticate locally for `sudo apt-get --no-remove install --only-upgrade mesa-vulkan-drivers`. Check the exit status, package versions and pending kernel. Reconfirm idle work before the agreed `sudo systemctl reboot`. After reconnecting, verify the boot ID changed, the expected kernel and Mesa versions are active and the GPU initialized without new faults. Notify other users when the machine is available again.
4. Use a normally installed, sandboxed browser supported by Ubuntu. Browser installation is a separate system change. Leave AppArmor, browser sandbox, driver blocklists and experimental graphics flags alone. A denied launch is an environment failure.

## Qualification on a candidate fix

Start with a separate development machine. Require evidence of a relevant browser, library or driver fix before repeating any model tests on Strix. A successful probe alone is insufficient. Use the Linux checks below to record stock behavior, and reserve the live commands for an approved candidate configuration.

- On the packaged site, `node tests/device-check.mjs` checks the visible capabilities in Chrome without running a shader. `python3 tests/firefox-check.py` checks Firefox and Studio using geckodriver. The Firefox script starts an ephemeral headless session. A desktop browser session can differ.
- If a hardware adapter is available, run `node tests/device-check.mjs --compute` for three independent probes in Chrome. It blocks external model requests and stops at the first failure. The application exposes a single check in **Models**. An adapter response alone cannot qualify a model.
- With operator consent for model downloads, use `node tests/live.mjs --live --studio --sizes` to test the pinned pipeline in order at 512, 768 and 1024. Verify Studio input hashes and Library persistence. Test upscaling separately. Inspect the kernel log for new errors after each stage. Stop on a software adapter, reset, wrong result, device loss or hang. Do not retry a failing GPU repeatedly.
- Keep the existing compatibility guard until ordinary browser launches and repeated model tests are stable across fresh sessions. Report kernel, graphics packages, browser, reported architecture, output sizes, site digest, timings and the exact point of any failure. Treat simulation, compute, real model output and desktop execution as separate evidence.
