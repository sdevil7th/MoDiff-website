# MoDiff Web 0.2 · Studio integration

## Scope and constraints

Keep the existing MoDiff graph, node definitions, file contracts and desktop execution rules. Browser image generation and assistance are independent opt-in tools on the website. No desktop service is discovered or controlled. No deployment, account, model license acceptance or public DNS change is part of this pass.

## Work sequence

1. Preserve the 0.1 build, the pinned desktop pair and the known PNG checks. Build Studio from the paired client with an explicit website-only entry. Keep the authoring interface out of desktop startup. Read the chosen positive prompt directly from a node, validate the active workflow and insert a selected PNG through native commands. Keep the new Guide path and Undo.
2. Lead with Studio. Separate the actions that work here from desktop graph execution. Show the real model, download size and inference requirements before any download. Make Playground, Models, Examples and Library reachable on small screens.
3. Add local assistance for captioning, depth, text suggestions and transcription using reviewed Transformers.js ONNX weights. Test actual model output separately from UI checks. Keep user input intact until Apply. Give Stop and release for heavy work.
4. Let users edit an image without a model. Retain selected results in a local library on request. Offer plain PNG, native workflow package and optional metadata-bearing PNG with a privacy warning and explicit source relinking.
5. Verify authoring changes in the native client, production website, standalone checkout and an isolated desktop import. Exercise consent, cancellation, fallback, real images, persistence, stale workflow checks, layout and keyboard use.
6. Verify the identical production artifact on Windows NVIDIA, Linux Strix Halo and macOS Apple M6. Record hashes, runtimes, browser, device availability, output, elapsed time and failures separately. Exclude the unavailable cloud host. Keep private test runs isolated.

Full graph execution in a browser requires a different desktop policy. The website must never report a graph as executed when only a prompt was copied. Additional diffusion routes are admitted individually after review and real hardware checks.
