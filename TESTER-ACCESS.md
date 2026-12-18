# Historical individual beta access

The public hosts do not read tester IDs. These instructions apply to the protected beta through 0.4.0-beta.11. See [public hosting](PUBLIC-HOSTING.md).

The browser prompts for a username and password to restrict access to the
[private beta](https://modiff.sourav-das.in/app/). Generation runs locally.
Each tester receives a separate, expiring login. The operator's `modiff`
login stays private. Testers need neither a Netlify account nor GitHub access.

## Operator setup

Use PowerShell on the trusted Windows account that administers the project.
Run commands from the website root with Node 24 and the installed dependencies.
Sign in with `netlify login` if necessary. The [local CLI](scripts/tester-admin.mjs)
uses the signed-in Netlify CLI profile and targets only the MoDiff Web beta
project. There is no remote administration page.

```powershell
node scripts/tester-admin.mjs list | ConvertFrom-Json
```

The list contains tester IDs, statuses and expiration times in Unix milliseconds.
Record the ID assigned to each tester privately. Avoid putting personal details
in the store, repository or test output.

## Issue a login

Run the whole PowerShell block in a private, unrecorded session. The following
example gives one tester access for seven days. Durations are whole minutes from
1 to 129600. Choose the shortest useful duration. No email or invitation is sent.

```powershell
function New-MoDiffTesterCredential {
    param([int]$Minutes, [string]$Rotate)
    [string[]]$action = if ($PSBoundParameters.ContainsKey('Rotate')) { 'rotate', $Rotate } else { 'create' }
    $login = node scripts/tester-admin.mjs @action --minutes $Minutes --pipe | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$login) { throw 'Check the tester list before retrying.' }
    $secret = ConvertTo-SecureString -String $login.password -AsPlainText -Force
    [pscredential]::new($login.username, $secret)
}

$tester = New-MoDiffTesterCredential -Minutes 10080
$tester.UserName
```

Issuing or rotating a credential requires both `--pipe` and a pipe for stdout.
That pipe carries one sensitive JSON object with `origin`, `username` and
`password`. Never redirect to a file, tee it, enable transcription, or run
credential generation in CI. Shell wrappers can capture output in their own
pipes. The command cannot control what a downstream consumer does.

After approval to invite the person, share their login through a trusted
password manager's private sharing feature. If pasting into a password manager,
disable clipboard history and synchronization first. Copy the password with
`$tester.GetNetworkCredential().Password | Set-Clipboard`, paste it once, then
clear the clipboard with `Set-Clipboard -Value ''`. Keep the username and
password out of URLs, chat, screenshots, shell history and issue reports.
The server cannot recover a lost password.

## Rotate or revoke

Use the ID from the list or the issuance step. Rotation replaces the password
and starts a fresh lifetime for an active tester. Revocation disables the ID.
Create a new ID for returning testers whose access has expired or been revoked.

```powershell
$id = $tester.UserName
$replacement = New-MoDiffTesterCredential -Minutes 1440 -Rotate $id
```

To end access, run `node scripts/tester-admin.mjs revoke $id` and confirm
`revoked` with `node scripts/tester-admin.mjs list`. If a command fails or the
output pipe breaks, inspect the list before retrying. Revoke any unclaimed
login. A credential can become active before the local process receives it.

## Temporary test

For an automated check, create a short-lived login and pipe it directly to
the test. With a verified invite build in `dist`, the following uses no
clipboard and revokes the account on exit. If interrupted, check the list and
revoke the temporary ID manually.

```powershell
$qa = node scripts/tester-admin.mjs create --minutes 15 --pipe | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$qa) { throw 'Check the tester list.' }
try {
    $qa | ConvertTo-Json -Compress | node tests/netlify-check.mjs --auth
    if ($LASTEXITCODE -ne 0) { throw 'Hosted check failed.' }
} finally {
    node scripts/tester-admin.mjs revoke $qa.username
    Remove-Variable -Name qa
    if ($LASTEXITCODE -ne 0) { throw 'Check the tester list and confirm revocation.' }
}
```

## Scope and limitations

Each ID has a random 32-byte password. The server stores only a SHA-256 digest
of the complete Basic authorization header and an expiration timestamp. It
replaces revoked entries with a marker. Writes use creation or revision
preconditions and a read-back check. The Function uses a strong read on
each tester request. [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/)
stores are shared across deploys of this site. Only deploy trusted code.

Revocation or expiration denies the next protected request. Already delivered
files, running jobs, browser-local drafts and downloaded models remain on the
device. Basic login has no in-app logout. Use a dedicated browser profile on
shared hardware. For a disposable session, close all private windows when done.
See [Netlify beta hosting](NETLIFY-BETA.md) for release verification and operator
credential rotation.
