# Ba9chich on Windows

Sout can receive the payment POST described in your Ba9chich dashboard. Incoming payments are stored for review only. A 1-Diamond simulation should appear even with a minimum of 10. A successful POST confirms receipt. Sender authentication remains unverified.

## 1. Check the code without an account or a tunnel

Use PowerShell. These tests run HTTP POSTs on random loopback ports and use temporary databases. The Edge test substitutes the clipboard and all paid providers.

```powershell
Set-Location 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader'
$env:Path = "$PWD\.tools\node-v24.24.0-win-x64;$env:Path"
npm.cmd run test:webhook
npm.cmd test
npm.cmd run test:browser
```

On a fresh clone use Node 24 LTS and `npm.cmd ci` first. The webhook suite is also included in `npm.cmd test`.

## 2. Open a clean local test dashboard

Stop a previous reader using these ports with Ctrl+C. In the first PowerShell window, use these commands for a separate demo database. This starts the same application without loading your `.env`. It leaves existing queues, sessions and keys alone.

```powershell
Set-Location 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader'
$env:Path = "$PWD\.tools\node-v24.24.0-win-x64;$env:Path"
$env:NODE_ENV = 'development'
$env:ALLOW_PAID_TESTS = 'no'
$env:DATA_DIR = "$PWD\.data\webhook-test"
$env:PORT = '3100'
$env:WEBHOOK_PORT = '3101'
Remove-Item Env:WEBHOOK_PUBLIC_ORIGIN -ErrorAction SilentlyContinue
node index.js
```

The startup message must show the webhook-only listener on **3101** and the dashboard on **3100**. If startup fails, resolve the port conflict first. Use a new PowerShell window and normal `npm.cmd start` later to return to your original data.

Open [the test dashboard](http://127.0.0.1:3100), choose **Gouba** and check **Voice & filters** for a minimum of 10. Open **Connect Ba9chich**, click **Create webhook URL**, then **Copy webhook URL** and **Watch for delivery**. The first URL is labeled **Local only**. Never share it, display it on stream or paste it into chat. It is separate from the OBS link.

## 3. Verify receipt locally

In a second PowerShell window run the following block after copying the local URL. It reads the link from the clipboard without printing it. It only submits to the dedicated local receiver.

```powershell
$hook = (Get-Clipboard -Raw).Trim()
if ($hook -cnotmatch '^http://127\.0\.0\.1:3101/webhooks/ba9chich/[A-Za-z0-9_-]{43}$') {
    throw 'Copy the local Sout webhook URL first.'
}
try {
    $payload = @{
        paymentID = 71001
        amount = 1
        asset = 'DiamondsTND'
        message = 'ahla bik ya bro tahki berrasmi?'
        donor = @{ username = 'demo_donor'; fullname = $null }
    }
    foreach ($amount in 1, 10, 10) {
        $payload.amount = $amount
        if ($amount -eq 10) { $payload.paymentID = 71002 }
        $json = $payload | ConvertTo-Json -Compress
        $result = Invoke-WebRequest -UseBasicParsing -Uri $hook -Method Post -ContentType 'application/json' -Body $json -Verbose:$false -ErrorAction Stop
        $result.StatusCode
    }
} catch {
    Write-Warning 'Local POST failed. Check the port and copy an enabled local URL.'
} finally {
    Remove-Variable hook, result -ErrorAction SilentlyContinue
}
```

Expect three HTTP 200 responses. The inbox displays newest first. For a fresh Gouba database you should see the following.

| Payment ID | Amount | Result |
| --- | ---: | --- |
| 71001 | 1 | Skipped · Below minimum |
| 71002 | 10 | Pending approval |
| 71002 repeated | 10 | Duplicated, first receipt preserved |

If you repeat this test, those IDs will already exist. Use fresh integer IDs to repeat the first-delivery checks. Nothing plays automatically. **Confirm & play private cue** on an eligible first receipt gives one chime in that dashboard tab. No OBS source is needed. The review rechecks the current filters. A repeat click cannot create a second job for the same payment.

## 4. Optional real Ba9chich test through a temporary HTTPS tunnel

Only do this when you want an external delivery. Keep the receiver local until then. A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) provides a temporary public hostname without requiring an account. The tunnel operator handles HTTPS traffic, including the private URL and any payment data. Use the dashboard simulation and avoid running this during a real stream. Record any existing Ba9chich webhook configuration privately before changing it so you can restore it.

**Window 2** — install [cloudflared for Windows](https://developers.cloudflare.com/tunnel/downloads/) if needed. If installed already, skip installation. Reopen this window if the command is missing from PATH after installation.

```powershell
winget install --id Cloudflare.cloudflared --exact
```

Check Window 1 still reports the dedicated receiver on 3101. Forward **only 127.0.0.1:3101**. Never forward port 3000 or 3100. This PowerShell filter prints the public origin only and suppresses request diagnostics. Keep the command running.

```powershell
cloudflared tunnel --url http://127.0.0.1:3101 2>&1 | ForEach-Object {
    if ("$_" -match 'https://[a-z0-9-]+\.trycloudflare\.com\b') { $Matches[0] }
}
```

**Window 1** — press Ctrl+C to stop the local test reader. Keep the same PowerShell window so the temporary settings from step 2 remain in effect. Run the following and paste only the public HTTPS origin printed by Window 2, without a path or trailing slash. This value contains no webhook token.

```powershell
$env:WEBHOOK_PUBLIC_ORIGIN = Read-Host 'Temporary HTTPS origin'
node index.js
```

1. Reload [the dashboard](http://127.0.0.1:3100). Open **Connect Ba9chich** and confirm the **Public HTTPS URL** badge. Click **Create webhook URL** if needed, or **Replace URL** to invalidate the local test link. Make sure Sout shows **Enabled** and click **Copy webhook URL**. Creation alone proves no delivery.
2. In your Ba9chich dashboard enable the webhook, paste the complete copied address into **Webhook URL** and **save**. The public tunnel origin on its own is insufficient. No separate Ba9chich secret or password is requested by Sout.
3. In Sout, click **Watch for delivery**. In Ba9chich, click **Simulate a payment of 1 Diamond**. Look for **New delivery received**. If needed, use **Refresh**. Compare the payment ID, UTC timestamp, amount, asset and message with Ba9chich. The watch highlights a new arrival. It cannot identify a simulation automatically. A repeated ID may show **Duplicated** and the original receipt details.
4. If nothing arrives, check that both sides are enabled, Ba9chich changes were saved, the terminal is still running and the saved hostname matches this tunnel session. A browser GET to the webhook URL cannot test a payment. Do not share screenshots containing the link.
5. Restore the earlier Ba9chich settings, or disable the webhook there and save. In Sout click **Disconnect** to revoke this test URL. Stop the tunnel in Window 2 with Ctrl+C, then stop the reader in Window 1. Close the temporary shells to discard their settings. Clear any clipboard history that contains the private URL. Each new Quick Tunnel gets a new hostname, so copy the new URL and save again for subsequent tests.

## 5. Test approval and OBS with existing credentials

Use the existing test database and enabled URL. Keep the Cloudflare process running. Skip the cleanup in step 4 if keeping that configuration. Only stop the Sout reader with Ctrl+C in its own PowerShell window. These variables last for this shell. Keep its existing `WEBHOOK_PUBLIC_ORIGIN` if set. The test sender also works with a local-only URL. No URL replacement is needed.

The following command enables paid use for confirmed actions. Keep the dashboard on loopback. Local demo accounts can be accessed by other users of this machine. Make sure your existing `.env` contains the two provider keys and positive conservative cost estimates. Leave the existing app key in place.

```powershell
Set-Location 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader'
$env:Path = "$PWD\.tools\node-v24.24.0-win-x64;$env:Path"
$env:NODE_ENV = 'development'
$env:DATA_DIR = "$PWD\.data\webhook-test"
$env:PORT = '3100'
$env:WEBHOOK_PORT = '3101'
$env:ALLOW_PAID_TESTS = 'yes'
$env:OPENAI_MODEL = 'gpt-5.4-mini'
$env:GROQ_FALLBACK = 'no'
node --env-file=.env index.js
```

1. Open [Sout](http://127.0.0.1:3100) as the streamer with the enabled webhook. In **Voice & filters**, select OpenAI GPT-5.4 mini, ElevenLabs v4 Turbo and your authorized voice ID. Save. The voice also applies to manual tests. Keep TTS enabled and use a minimum of 10 or less for the local sample.
2. Keep the existing OBS Browser Source if it already connects to this streamer on port 3100. Otherwise use **Copy OBS link** and paste it into a Browser Source. Close any browser test overlay so OBS is first. If prompted, use **Interact** in OBS to unlock audio. Wait for **Overlay ready**. Test off-air.
3. Prepare the commands below in a second PowerShell window. Before pressing Enter on the last line, use **Connect Ba9chich → Copy webhook URL** so the clipboard contains the private URL. The helper sends a synthetic 10-Diamond delivery with a fresh negative ID directly to the local receiver. It never contacts the copied hostname or prints the URL. Compare its printed ID and message to the inbox. This tests the same receiver path as an external callback.

```powershell
Set-Location 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader'
Get-Clipboard -Raw | & '.\.tools\node-v24.24.0-win-x64\node.exe' '.\scripts\test-delivery.js'
```

4. Expect HTTP 200 and **Pending approval** with no provider charge. For an actual delivery, independently check the payment and message in Ba9chich. Use **Older deliveries** to find the first receipt if a duplicate is on top. **Approve & play on OBS** asks for explicit paid confirmation. A private cue only plays a local chime.
5. After confirmation, watch **Queued → Converting → Generating speech → Playing → Completed**. Fast stages can finish between screen updates. Check OBS audio and **Measurements** for the Ba9chich payment ID, returned model, token usage, estimated token cost and timing. Queue wait starts at approval. Saved phrases, Arabic passthrough and cache hits can bypass conversion. Speech can still cost money. A full uncached run normally reserves two calls.
6. Refresh the dashboard and check that the same payment cannot be approved again. Failed, skipped and interrupted approvals remain closed to avoid repeat billing or playback. Use a new synthetic delivery for another test. Stop Sout with Ctrl+C when finished. To return to simulation in the same window, set `$env:ALLOW_PAID_TESTS = 'no'` and run `node --env-file=.env index.js`.

## Exposure and safeguards

- Only **POST** to `/webhooks/ba9chich/<private-token>` is handled on the receiver. The loopback server has no dashboard, static content, login, owner API, OBS or Socket.IO handlers. It ignores query, header and payload routing hints. Unknown, disabled and revoked links get the same generic 404. The old `POST /webhook` on the dashboard remains disabled.
- Each owner gets an independent random 32-byte token, stored as a digest for lookup and an encrypted copy for owner retrieval. The hostname comes from `WEBHOOK_PUBLIC_ORIGIN` or a fixed loopback origin. The local-only label describes the generated URL. Only stopping a previously opened tunnel removes network exposure.
- Dashboard status describes **Sout's** setting only. **Disable in Sout** temporarily rejects deliveries. **Replace URL** revokes the old token and enables a new one. **Disconnect** revokes the link and leaves past payments visible. Save corresponding changes in Ba9chich. Changing a URL never resets payment deduplication.
- The inbox pages through 20 deliveries at a time, including skipped and duplicate events. Every valid first payment is kept once per provider, owner and signed integer ID. Later attempts add minimal delivery metadata. Skips and duplicates receive HTTP 200 after commit. Storage failure returns 503. Requests require JSON within 16 KiB, safe integer payment IDs and finite numeric amounts. Limits include 90 requests per token and 600 total per minute.
- Both `"asset": "DiamondsTND"` and `"asset": { "name": "DiamondsTND" }` produce the same asset name. The dashboard shows the asset name from the first payment with surrounding whitespace removed, including unsupported assets. Negative IDs keep their sign. The sign cannot establish that an event is a simulation. The donor and its username and fullname fields may be absent. Missing, null or blank usernames display as Anonymous.
- For a validation failure, check the Sout terminal for `ba9chich_validation_failed`. Warnings use fixed field names, expected types or limits, a type label when available, and HTTP status. They omit the private URL, field values, headers and request body.
- Sout accepts only `DiamondsTND` and `Diamond` after trimming surrounding whitespace and ignoring case. Review also requires a positive amount at or above the minimum, usable text and enabled, unblocked settings. Points, other assets, missing text and amounts below the minimum remain visible. Paid approval requires a dashboard session, the current enabled link, a ready overlay and confirmation for the original receipt.
- The observed `X-Message-Signature` looked like Base64 and no timestamp header was detected. These observations cannot authenticate the sender. Before implementing verification, obtain the signing specification, signed bytes, trusted key distribution, recipient binding and replay rules from [Ba9chich](https://www.ba9chich.com/en).
- The supplied schema has no recipient, signing algorithm or documented test indicator. Anyone holding the URL could submit a payment. For each new delivery, including retries, the inbox shows safe signature-related header names as received by Node, their apparent encoding when recognizable, and whether a timestamp header was present. Values are discarded. Older deliveries retain only a presence indicator. The raw bytes are available in memory during the request and discarded afterward. No past or new receipt automatically enters the speech queue. A successful simulation does not establish sender authenticity.
