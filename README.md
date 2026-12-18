# Sout · Tunisian donation reader

Run two isolated streamer dashboards and OBS players locally. The default uses deterministic example readings and a short locally generated chime. Ba9chich POSTs go to a private, unverified inbox. No account, payment, hosted database or API key is needed for the demo.

## Browser-first private beta

Start with the [single beta checklist](docs/BETA.md) for the Windows sound check, Linux deployment and rollback. OBS is optional.

## Guided browser sound check

On this Windows checkout, run `.\Sout-Off-Air.cmd` from PowerShell. It uses the bundled Node 24 runtime and opens a temporary loopback dashboard on available ports. Select Makki and follow the browser steps there. A fresh synthetic 10-Diamond event goes through the actual receiver. No tunnel, real payment or webhook clipboard command is needed. You can also copy a private link for OBS.

The launcher reads Makki’s settings from `.data/webhook-test/reader.sqlite` in read-only mode when available. Jobs, links, sessions and settings live in memory. Confirming a synthetic donation authorizes live provider usage for that payment independently of the normal server’s `ALLOW_PAID_TESTS` switch. Only the aggregate UTC-day reservations for paid tests persist in `.tools/off-air-budget.sqlite`. The launcher checks those totals plus usage in the webhook-test database. Other instances and provider accounts do not share its ledger. Avoid simultaneous paid testing elsewhere. Exit via **End test & exit** or Ctrl+C.

## Windows quick start

Use Windows PowerShell from the repository. This workspace has a verified portable Node 24 installation in the ignored `.tools` folder. The first command makes it available in this PowerShell window.

```powershell
Set-Location 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader'
$env:Path = "$PWD\.tools\node-v24.24.0-win-x64;$env:Path"
node --version
npm.cmd ci
npm.cmd test
npm.cmd run dev
```

On a fresh clone, install [Node.js 24 LTS](https://nodejs.org/en/download) version 24.14 or newer in that line, reopen PowerShell and omit the portable PATH line. Check [Node release support](https://nodejs.org/en/about/previous-releases). `npm.cmd` avoids PowerShell script execution policy problems. The commands also work as `npm ci`, `npm test`, `npm run dev` and `npm start` when npm scripts are enabled.

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)**. Use that exact loopback address. `/ba9chich` redirects there. The optional-file message when `.env` is absent is normal. Stop with Ctrl+C. To run without file watching use `npm.cmd start`. Run one copy at a time. If port 3000 is taken, set `$env:PORT = '3100'` before starting and use that port in the URL. No Windows firewall opening or tunnel is needed.

## First sound check

1. Choose **Gouba**. Open **Voice & filters** and check the inclusive minimum of 10 diamonds. Return to **Studio**, click **Open player**, then **Enable audio** if prompted. Wait for **Overlay ready**.
2. Open the home address in a separate fresh tab and choose **Makki**. Check the minimum of 2. Open that overlay too. Each dashboard stores its own session in the tab. Duplicating an existing tab can copy the session. Use **Sign out** if needed.
3. Keep the example and **Local cue**. Send 5 diamonds from Gouba. Expect **Below minimum** and silence. Send a separate 5 from Makki. Only Makki plays. Send 10 from Gouba. Only Gouba plays.
4. Save a different minimum, stop the server, start it again with `npm.cmd start` and reload. The SQLite database retains the value. Restore 10 and 2 for the original demo.
5. The automated test below delivers the same 10 twice and checks exactly one playback. Each normal button press creates a new donation. Pressing twice intentionally creates two IDs.

```powershell
node --test --test-name-pattern "Gouba 10" test/server.test.js
npm.cmd test
npm.cmd run test:webhook
npm.cmd run test:browser
npm.cmd run test:voice
```

The Node suite uses isolated SQLite files and an embedded PostgreSQL build. No live services are contacted. The browser test requires installed Microsoft Edge, launches it headlessly on a temporary port, checks WAV and simulated MP3 playback and writes ignored screenshots under `test-results`. The last command builds a local chime in memory. All are independent of your dashboard data.

## Use the studio

- **Send to overlay** queues one test for the signed-in owner. **Private preview** plays only in the requesting dashboard tab. Both honor the saved minimum, TTS switch and blocked words. The dashboard otherwise stays silent.
- **Next example** cycles through the seven demonstration phrases. Arabic text and saved corrections work offline. For another message, enter a spoken reading or use a configured converter. Unrecognized simulated Arabizi produces a text alert.
- **Edit reading** on an activity entry loads the original and the reading separately. Enter a corrected full phrase, preview, then **Save phrase**. Clear the override to reuse the saved correction. **Forget phrase** removes it. Matches are exact, including punctuation and case.
- **Voice & filters** controls minimum, volume, browser speed, voice ID, TTS, blocked substrings and word pronunciations. One example is `m3kky = مكّي`. The defaults include `Gouba → ڨوبا`, `Makki / m3kky → ماكّي` and editable `bro = برو`. Turning off TTS clears pending jobs and stops playback.
- **Measurements** shows a private conversion history and separate playback statistics. **Activity** shows individual readings, errors and timings. The sidebar counts budget reservations for the current UTC day.
- **Connect Ba9chich** creates a private URL. **Watch for delivery** highlights the next POST even if 1 Diamond falls below the minimum. Check each payment in Ba9chich. A private cue plays one local chime. **Approve & play** separately authorizes one paid job for that payment. Choose the donation models and voice under **Voice & filters**. Manual Studio tests have their own model selectors.

## Test Ba9chich on Windows

Run `npm.cmd run test:webhook` for credential-free POSTs against temporary SQLite and embedded PostgreSQL stores. For the dashboard walkthrough and exact PowerShell commands see [Ba9chich setup and temporary HTTPS testing](docs/BA9CHICH.md) and [approval through OBS](docs/BA9CHICH.md#5-test-approval-and-obs-with-existing-credentials).

`WEBHOOK_PORT` defaults to **3101** on 127.0.0.1. Only this listener accepts payment POSTs. Leave `WEBHOOK_PUBLIC_ORIGIN` empty for local testing. To test Ba9chich externally, supply the temporary HTTPS origin through the shell before starting Sout. Keep the dashboard port private. Neither setting contains a streamer token.

## Optional provider tests

Create only the accounts needed for the stage you want to test. No provider is contacted by default. [OpenAI API](https://developers.openai.com/api/docs/quickstart) handles Derja conversion with [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) first. [GroqCloud](https://console.groq.com/docs/model/openai/gpt-oss-120b) is an optional alternative for `openai/gpt-oss-120b`. [ElevenLabs](https://elevenlabs.io/docs/overview/models) supplies speech. Check each account's API access, pricing, quotas and data handling before using real text. Use synthetic messages you own for early tests.

Make a private file once. Do not overwrite an existing one.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
notepad.exe .env
```

| Scope | Values to configure |
| --- | --- |
| Local | Leave `NODE_ENV=development`. `DATA_DIR` defaults to `.data`. A local app key is generated there. Keep this folder private. |
| Shared conversion | Set `OPENAI_API_KEY` for OpenAI. Leave `OPENAI_MODEL=gpt-5.4-mini` initially. An override must support the same Responses parameters. Optionally add `GROQ_API_KEY`. Set `GROQ_FALLBACK=yes` only if sending the same message to Groq after an explicit OpenAI 429 is acceptable. |
| Shared speech | Set `ELEVENLABS_API_KEY` with voice read and generation access. Set `ELEVENLABS_VOICE_ID` to a voice you may use. The previous ID is the default for new accounts. Change an existing account's saved ID under Voice & filters. |
| Per streamer | Session, OBS access, queue, usage, phrase corrections, nickname overrides, moderation, playback and any future Ba9chich credential. No streamer passwords or provider credentials in this file. |
| Optional hosted | PostgreSQL URI, Supabase settings, allowed user IDs, canonical origin and a separate application secret. See [hosting](docs/HOSTING.md). |

Set positive conservative upper estimates from your account rates. `MAX_TEXT_USD_PER_CALL` is USD for one bounded text call including input and output. `MAX_SPEECH_USD_PER_1K` is USD per 1,000 characters for your most expensive enabled voice/model. Zero blocks that paid stage. The server reserves each call separately before generation, including a fallback, even if a timeout leaves billing uncertain. The limits default to 30 calls and 3,000 speech characters per owner per UTC day, plus 120 calls and $2 **estimated** service-wide per UTC day. Lower the limits while testing. A full uncached conversion and speech test normally reserves two calls. These settings cannot guarantee the size of an invoice. Configure provider-side restrictions too.

For deliberate live testing only, stop the existing process and run in PowerShell with the private file configured.

```powershell
$env:ALLOW_PAID_TESTS = 'yes'
npm.cmd run test:voice -- --live
npm.cmd start
```

The voice check makes a metadata request only. Successful lookup does not prove synthesis compatibility. Reopen Studio, choose a provider and explicitly confirm each test. A live call can cost money. Any local user with access to this demo server can sign into either demo, so keep this window brief and private.

1. Choose OpenAI and Local cue. Review the Arabic reading in Activity. Compare against [41 human review cases](test/corpus.js). Check ambiguity, numbers, negation, nickname pronunciation, code-switches, jokes and question meaning with a native Tunisian listener. The automated corpus test injects expected provider output and checks request/response handling. It cannot score linguistic accuracy.
2. Enter an approved reading and try **Private preview** with v4 Turbo first. The approved text bypasses conversion. Compare Flash v2.5 and Multilingual v2 with the same voice, message, speed and volume. A failed voice/model check stops that test. There is no automatic paid synthesis retry.
3. For an end-to-end trial, clear the override, choose both real providers and use new short phrases with an idle queue. Compare repeated samples in Measurements. Approval measures webhook receipt to job creation. The wait after job creation is split between waiting for a ready overlay and queue time. Conversion measures the text stage. Speech includes voice access and generation. Player startup measures first forwarded audio to the browser’s `playing` acknowledgement. Speech streaming and playback can overlap. First audio and browser start are cumulative from job creation. Only a recording can confirm audible OBS output.
4. Playback statistics group the most recent 200 events by configuration. Short means at most 100 UTF-16 code units. Idle means a wait up to 100 ms. Median and nearest-rank p95 use successes. Failed runs are counted separately. The two-second idle target is provisional. Local fixtures, cached results and synthetic transport tests provide no evidence of real provider quality, cost or latency.

## Check whether OpenAI was called

Open **Measurements → Conversion history**. Pages are scoped to your account. Local cue affects only speech. An OpenAI conversion can still consume tokens with the chime. An edited reading, saved correction, Arabic passthrough, simulation or local conversion cache hit bypasses a new conversion request. Pending overlay tests wait for playback and can consume budget once the overlay connects.

Each API attempt shows its UTC start, latency, returned HTTP status, returned model, [request ID](https://developers.openai.com/api/reference/overview) and response ID when available. The conversion latency includes all attempts and local work. For a provider failure with no response the app cannot confirm receipt. Historical rows predate the new measurements and cannot be backfilled. A known missing value is marked unavailable.

Input, output and total counts come from the [Responses API usage object](https://developers.openai.com/api/reference/resources/responses/methods/create/). The token estimate uses standard [GPT-5.4 mini pricing](https://developers.openai.com/api/docs/models/gpt-5.4-mini) of $0.75 per million uncached input tokens, $0.075 per million cached input tokens and $4.50 per million output tokens. Provider-cached input is a subset of input. Reasoning tokens are already included in output. The optional [Groq model](https://console.groq.com/docs/model/openai/gpt-oss-120b) uses its own rates. Rates checked December 16, 2026. Other model prices or missing usage are shown as unavailable.

**Reserved** is the conservative amount held against the spending cap for the entire job, including any speech. **Est. token cost** is the text provider estimate for a single attempt. The estimate does not change the cap or predict account-specific discounts, credits or taxes. To reconcile requests, check [OpenAI usage](https://help.openai.com/en/articles/10478918-reviewing-api-usage-and-costs) in the correct organization and project, select the UTC date, clear filters and review Responses and chat completions.

Stop with Ctrl+C. To return to simulation, keep `ALLOW_PAID_TESTS=no` in the file, then run the following.

```powershell
Remove-Item Env:ALLOW_PAID_TESTS -ErrorAction SilentlyContinue
npm.cmd start
```

## Manual OBS checklist

- Copy the private OBS link from the right account. Add a Browser Source in OBS, paste it and keep one active source per streamer. Treat the full link as a secret. Do not show the source properties on stream.
- Close an earlier browser test overlay so OBS becomes the active player. If needed, use OBS **Interact** and **Enable audio**. Confirm that the idle background is transparent.
- Send one example above the threshold. Verify one alert and a single chime in a local recording, the correct mixer level, no double monitoring and no sound from the dashboard. Use a second account to check separation.
- Open another overlay. It should report standby. Close the first one and confirm the next event goes to the remaining player. A clip interrupted mid-play must never replay.
- Try **Skip**, **Clear queue**, blocked text and a below-minimum event. Rotate the link, confirm old access stops, and paste the new one. Restart the server and verify reconnect, retained settings and pending playback.
- Test scene changes, browser-source refresh and audio monitoring before a real broadcast. No OBS application or live donation account is needed for the headless Edge test.

## Code map

`index.js` starts one backend with one in-process worker. `src/server.js` owns HTTP and Socket.IO authorization. `auth.js` handles identity, token digests and the credential vault. `jobs.js` and `worker.js` own acceptance, ordering and playback. `derja.js` and `speech.js` separate transcription from synthesis. `usage.js` enforces budgets. `simulation.js` contains local fixtures. `receiver.js` isolates webhook HTTP traffic and `ba9chich.js` manages private routing and unverified receipts. `public/` holds the studio and playback client. See [operational details](docs/HOSTING.md) for storage, limits, recovery and live blockers.
