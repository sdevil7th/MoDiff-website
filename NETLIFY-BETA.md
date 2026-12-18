# Historical private beta on Netlify

These instructions apply through 0.4.0-beta.11. Use [public hosting](PUBLIC-HOSTING.md) for the current release.

The invite edition serves five browser workflows at
[modiff.sourav-das.in/app/](https://modiff.sourav-das.in/app/).
The portfolio uses a separate project at the apex. The DNS zone contains
dedicated Netlify records for the `modiff` hostname. Keep HTTPS enforced.
The private GitHub repository controls source access only.

## Access

The [Netlify project](https://app.netlify.com/projects/modiff-web-beta)
uses a legacy Free account without native private project visibility.
The [server function](scripts/netlify-gate.mjs) authenticates every request
before returning any file. Only the custom HTTPS origin can accept the
credential. Netlify project and deploy aliases return no app content.
The public directory contains one generic unavailable page. Neither the
site code nor the studio catalogs are present in that directory.

The browser prompts for HTTP Basic credentials. The operator login
uses the username `modiff` and a dedicated password consisting of 32 random
bytes encoded as unpadded base64url. Store it in a secure credential store.
Use a private browser window and close all private windows to end a test
session. There is no in-app logout. Keep this credential private.

Use [individual tester logins](TESTER-ACCESS.md) for everyone else.
The operator creates, rotates and revokes IDs locally. Each ID has a random
password and a fixed expiry. The function checks the current digest and
expiry on every tester request with a strong read from the project's
Netlify Blobs store. A failed read returns 503. Disabled and expired IDs
receive 401. No redeployment is needed for these changes. A visitor who
already downloaded a file can keep it. Browser storage remains scoped to
the site and profile, so testers sharing a computer should use separate
browser profiles.

Set the project's `MODIFF_ACCESS_SHA256` to the lowercase SHA-256 hex digest
of the entire HTTP Authorization value, including the `Basic ` prefix and
standard base64 encoding of the ASCII username, colon and password. A
missing or invalid digest returns 503. Keep the original credential out of
the project environment, repository, build, command line and log files.
To rotate, set a fresh digest in this project only, deploy a new version,
check the old credential fails and the new one works, and verify the aliases.
Do not restore a historic deployment with a retired digest.

## Runtime delivery

The seven Transformers.js tools on the protected domain load the approved
ONNX WebAssembly file as numbered pieces of one gzip stream. Each request
to `<runtime>.wasm.part/<index>` returns up to 256 KiB with a zero-based
`X-MoDiff-Part` index and count plus `X-MoDiff-SHA256` over the part bytes.
Every piece requires authentication. The worker checks size and digest,
retries a transient failure twice and uses a 40-second deadline per attempt.
Earlier verified pieces survive a retry within that job. Stop, refresh and
a new job discard the in-memory runtime. The existing model cache is separate.

The assembled runtime must match the pinned uncompressed size and SHA-256
before ONNX receives it. The old single-file URL stays available for release
comparisons and local builds. Slow transfers through that URL can still hit
the [Netlify streaming limit](https://docs.netlify.com/build/functions/api/).
The browser worker uses the numbered requests on the beta domain.

## Releases

GitHub Actions verifies changes without production credentials. The first
beta uses a manual Netlify deployment of the audited build. Git pushes do
not publish it. The local paired client includes the approved, optional
gallery thumbnails. Clean Git builds can contain fewer preview images.
Compare the manifest before promoting an artifact.

Run from the website root with Node 24, npm and a signed-in Netlify CLI.
Use a new manifest filename for each release. Review the target project
and account with `netlify status` before deploying. The link lives under
the ignored `.netlify/` directory.

```sh
npm ci --ignore-scripts
npm run verify:invite
node scripts/release.mjs --out output/beta-candidate.json
node scripts/netlify-package.mjs --release output/beta-candidate.json
node tests/netlify-package.mjs
netlify deploy --site modiff-web-beta --no-build --dir output/netlify/public --functions output/netlify/functions --skip-functions-cache
```

Never deploy `dist` directly. It contains the unprotected application.
The [Netlify configuration](netlify.toml) uses only the packaged public
directory and server function. To rehearse protection on an empty project,
use `node scripts/netlify-package.mjs --probe` in place of the release bundler.
The probe serves a short confirmation behind the same access check.

Check the draft permalink without credentials. Expect HTTP 401 for the
root, editor, a catalog file and a worker. Promote that exact deploy only
after approval. Keep the previous protected deploy for rollback. If the
access check fails, restore a known protected version with a current
digest or disable the project before further testing. Leave the portfolio
project and the DNS zone's other records unchanged.

## Hosted verification

Use disposable QA directories with the same verified `dist` and input PNG
as in [development](DEVELOPMENT.md). Verify the release with
`node scripts/release.mjs --check output/beta-candidate.json` on each host.
The external test commands read a single JSON object via stdin containing
`origin`, `username` and `password`. Supply it from a trusted local secret
store using a pipe. The only accepted beta origin is
`https://modiff.sourav-das.in`. Do not put the password in test arguments.

| Command | What it checks |
| --- | --- |
| `node tests/netlify-check.mjs --auth --all-files --alias=https://modiff-web-beta.netlify.app` | Guest denial before and after authentication, exact file hashes, CSP, framing, WASM MIME, missing routes and the five browser starters. A separate Chrome context verifies the runtime download against the manifest. Append another `--alias` with the actual deploy permalink. |
| `node tests/private-frame.mjs --private` | Same-origin Studio and blocked external framing. |
| `node tests/invite.mjs --private` | Browser model choices and exclusion of the two research workflows. |
| `node tests/device-check.mjs --private --compute` | A real adapter and three small numerical checks. |
| `node tests/netlify-runtime-live.mjs --private --slow` | With a temporary tester ID, use Chrome's network emulation at 32 KiB/s, verify every piece and the final 14,264,838 bytes. |
| `node tests/netlify-runtime-live.mjs --private --revoke` | Revoke the temporary ID in a separate terminal at the prompt. Verify the next request in the same browser is rejected. Use `--denied` instead with an expired or revoked login. |
| `node tests/choose-run-live.mjs --private --live --task=depth` | Actual Studio run for `depth`, `caption` or `generate`. |
| `node tests/media-live.mjs --private --live --task=wan` | Actual video with `wan` or music with `ace`. |

Repeat each model command with `--cached` after the successful initial run.
Add `--drop-runtime-part` to the depth or caption command to abort the
sixth request. The test requires a retry of that piece alone, exactly one
request for every other piece and no full-file transfer.
Allow around 20 GB of downloads per supported GPU machine. Check Studio
output and the exported files, saved workflows, cache reuse and cross-origin
request boundaries separately. Remove only the disposable models through
the Models screen. Browser caches are scoped to a site and a profile.
Models saved on loopback or a previous hostname remain separate.

## Disposable Linux runner

The [hosted Linux check](.github/workflows/hosted.yml) runs only by manual
dispatch on the private repository's main branch. Use a fresh temporary
tester with at most 30 minutes of access. Supply its single JSON object
through the GitHub Actions secret `MODIFF_LINUX_BETA_QA`. Keep the operator
login and Netlify account credentials on the operator's machine.

The only required dispatch input is the compressed release manifest.
Generate it from the reviewed local manifest with the following command.

```sh
node --input-type=module -e "import { gzipSync } from 'node:zlib'; import { readFileSync } from 'node:fs'; console.log(gzipSync(readFileSync('output/beta-candidate.json')).toString('base64url'))"
```

The runner verifies the hosted files against this manifest and uses a
gallery image for the CPU Studio checks. No QA profile is uploaded. For the
optional revocation check, wait for the final step to start, allow Chrome
to open the runtime, then revoke the temporary tester within 90 seconds.
Always remove the Actions secret and revoke the temporary tester after a run,
including when the workflow is interrupted.
