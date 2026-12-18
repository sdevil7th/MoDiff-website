# Hugging Face model access

MoDiff Web opens without an account. All models in the public browser catalog
were accessible anonymously when this version was verified. A cached model can
run without entering a token. Prompts and input media stay in the browser.

## If a model becomes gated

1. Start the workflow and confirm the download as usual. MoDiff tries each file
   anonymously. If the Hub identifies a [gated model](https://huggingface.co/docs/hub/en/models-gated),
   the browser displays **Hugging Face model access** for that repository.
   From an embedded Space, open MoDiff in its own tab and start the job there.
2. Follow the model link, sign in on huggingface.co and review any conditions.
   Request access if you want to proceed. Some authors approve requests manually.
   You can cancel the download and return after approval.
3. Once approved, follow **create a fine-grained token**. Verify that only the
   named model has read access. Hugging Face may omit a repository when you lack
   permission. Avoid general-purpose tokens and never use a write token.
   See [Hugging Face token permissions](https://huggingface.co/docs/hub/en/security-tokens).
4. Return to the direct MoDiff tab, enter the read token and choose **Use for
   this run**. A cancelled or expired dialog requires a new run. Each protected
   repository revision gets its own approval. You can choose a public model instead.

The browser can validate token format only. Hugging Face checks access. No
token is needed for ordinary network failures, model-host rate limits or GPU
compatibility errors. MoDiff does not accept terms or request access on your
behalf. Signing in on huggingface.co alone does not share browser cookies with
MoDiff.

## What stays on the device

MoDiff holds the token in memory for the current job. It does not write it to
workflows, URLs, model caches, browser storage or the library. Do not save it
in a shared browser or include it in feedback. Avoid sharing network traces
from authenticated downloads. Revoke a leaked token in
[Hugging Face settings](https://huggingface.co/settings/tokens).

Downloaded files, partial downloads and results can persist on this device.
Use a separate browser profile on shared computers and remove local models
from **Models** when finished. Removing a token on the Hub cannot erase
previously downloaded data. The custom domain and Space use separate browser
storage.

## Implementation and verification

The existing worker adapters retain their reviewed repository and file
constraints. [Hub access](src/hub-access.ts) handles only direct HTTP 401 or 403
responses with `X-Error-Code: GatedRepo` from the exact, immutable resolver URL.
A [dedicated worker channel](src/hub-dialog.ts) passes the user's choice once.
The [token field](src/HubAccessDialog.tsx) is disabled in frames. The prompt
times out after five minutes. Stopping the job closes its pending prompts.

A retry uses the original method and byte range with a fresh Authorization
header. Browser Fetch [removes Authorization on cross-origin redirects](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Authorization).
Subsequent signed URL requests are anonymous. The existing integrity, cache
and range checks still apply. Regular denials, unreviewed locations, kernel
downloads and redirected error responses cannot trigger a credential prompt.

Run these tests with Node 24 and Chrome after building the website.

```sh
node --test tests/hub-access.test.mjs
node tests/hub-browser.mjs
```

The unit tests exercise all four model adapters, cancellation, timeout and
token isolation. The offline browser test uses the built Playground and a
real Transformers.js worker, simulates a Hub challenge, checks cancellation
and retry, checks cross-origin redirect handling, verifies that a corrupt file
still fails and exercises the embedded fallback. It uses a synthetic value and
does not contact the Hub or prove access to an actual restricted model.
