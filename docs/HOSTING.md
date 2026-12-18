# Hosting and provider checklist

Use the [private beta launch checklist](BETA.md) for the runnable systemd and Caddy release. This document covers the design and recovery details. The production listeners both bind to loopback. Run one worker on the proxy host. The server holds a PostgreSQL session advisory lock and checks a stored APP_KEY fingerprint before recovering jobs.

## Release checklist

- [ ] Run one backend and worker with `NODE_ENV=production`. Exclude the Windows launcher, local data and `.env`. Verify demo login and off-air routes are unavailable. Use confirmed, allowlisted Supabase identities and test two isolated rooms.
- [ ] Back up PostgreSQL and the application key separately. Rehearse migrations 001–003 and `postgres.sql` in staging. Check the private `reader` schema, RLS and restoration before accepting traffic.
- [ ] Enforce HTTPS and the exact dashboard origin. Test authenticated WebSocket upgrades and reconnect. Route only the dedicated payment POST path to the webhook listener. Keep dashboard and receiver traffic separate.
- [ ] Store credentials in a secret manager. Redact URLs, bodies and headers. Set per-room and global limits, positive cost estimates and provider account caps. Keep paid mode off until the recording and billing checks pass.
- [ ] Require manual approval. For `X-Message-Signature` obtain the algorithm, trusted key distribution and rotation, exact signed bytes, recipient/account binding, replay protections, timestamp policy and authenticated test vectors. Base64 syntax and the absence of an observed timestamp do not settle these questions.
- [ ] For rollback, pause ingress and paid generation, drain or cancel queued work, stop the worker and revert to the compatible build. If restoration is needed, reconcile payment IDs, job states, links and spending reservations since the backup before restarting. Never replay a job with uncertain billing.

## Ba9chich delivery and authentication

Use the [Windows webhook walkthrough](BA9CHICH.md) first. The dashboard contract describes a signed integer paymentID, numeric amount and string asset. A simulator delivery observed by the account owner instead carried a negative paymentID, a nested `asset.name` string and no `donor.fullname`. Sout accepts both asset shapes and accepts only `Diamond` and `DiamondsTND` after trimming whitespace and ignoring case. The streamer enables their webhook, saves a custom URL and can simulate 1 Diamond. Neither the ID sign nor the asset shape proves a simulation. The schema provides no recipient, signing method or guaranteed simulation flag. An OBS link and a private webhook URL serve different purposes.

Forward only the dedicated payment POST path to the loopback webhook listener. Keep dashboard sessions, static assets and sockets behind the separate dashboard origin. Disable URL, request-body and header logging for the receiver and any reverse proxy. Restrict who can read the stored receipt data. Set retention and deletion policies for messages, usernames, payment IDs and delivery metadata before a public pilot.

The URL contains an independent random secret. The backend resolves a digest under an active owner and stores an encrypted copy for authenticated retrieval. The inbox records no raw requests, private headers or full names. Retries reference the original receipt under a unique provider, owner and payment ID key. Disabling pauses the route. Rotation or disconnect immediately invalidates it. Disconnect also removes any local provider credential and retains receipt history.

Treat every incoming event as unverified. For automatic playback, first obtain official documentation covering how to authenticate the exact request bytes, bind the recipient to an authorized account, prevent replay and handle key rotation and revocation. Ask for acknowledgement, retry, payment completion, asset and refund rules. Request redacted examples with field names intact and remove all secrets and personal data. The verification hook in `src/ba9chich.js` receives the original bytes in memory. A signature-like header supplies only a diagnostic hint. No event is promoted to the speech queue automatically. Keep old unverified receipts isolated even if a future adapter supports verified payments.

## Provision a private hosted pilot later

1. Choose one always-on Node 24 LTS service supporting HTTPS, WebSocket upgrade, long-lived connections and a configurable `PORT`. Use a single application instance and one in-process worker. Avoid scale-to-zero or overlapping processes during restarts. Terminate TLS at a trusted proxy, preserve the client Origin, pass Socket.IO on `/socket.io/` and restrict direct access to the application port. Configure per-client rate limits at the edge. The backend login limiter sees the immediate peer.
2. Create a Supabase project for [PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres) and [password-based Auth](https://supabase.com/docs/guides/auth/passwords), or use another private PostgreSQL server alongside Supabase Auth. Disable public signups for a private pilot. Provision each approved streamer with a verified email and their own Auth password via Supabase. Record each user's UUID. Keep service-role credentials out of the reader.
3. Create a dedicated PostgreSQL login for the backend. As database administrator provision a private schema owned by that login. For a database named `postgres` and a login named `reader_backend` the initial grants can be applied as follows. Provision the login password separately through secure management tools.

```sql
GRANT CONNECT ON DATABASE postgres TO reader_backend;
CREATE SCHEMA IF NOT EXISTS reader AUTHORIZATION reader_backend;
REVOKE ALL ON SCHEMA reader FROM PUBLIC;
```

4. Keep `reader` out of exposed Data API schemas. The app creates missing tables and indexes using [001.sql](../migrations/001.sql), [002.sql](../migrations/002.sql), [003.sql](../migrations/003.sql) and [postgres.sql](../migrations/postgres.sql) on startup via [db.js](../src/db.js). The runner substitutes PostgreSQL's sequence-backed primary key for SQLite autoincrement. Do not run the SQLite-flavored file directly in the PostgreSQL editor. Migrations are idempotent and run as the schema owner. [Row level security](https://supabase.com/docs/guides/database/postgres/row-level-security) has no browser policies. The table owner bypasses RLS and enforces owner-scoped queries in the server. Never grant client roles schema access or share the backend URI.
5. Supply secrets via the host's private settings. Use a direct database connection or a session pooler so the connection's schema search path persists. Use a percent-encoded PostgreSQL URI without SSL query overrides. Certificate validation is enabled. If needed mount the trusted database CA and set `NODE_EXTRA_CA_CERTS` to its path. Keep TLS verification enabled.

| Hosted setting | Meaning |
| --- | --- |
| `NODE_ENV=production` | Required to disable fake sessions and use PostgreSQL. Local mode binds only to 127.0.0.1. |
| `PORT` | Port passed by the host. The default is 3000. |
| `WEBHOOK_PORT` | Separate loopback HTTP port for webhook POSTs, default 3101. |
| `WEBHOOK_PUBLIC_ORIGIN` | Required dedicated HTTPS origin for delivery on a different host name. Leave blank only in local mode. |
| `PUBLIC_ORIGIN` | Canonical HTTPS origin such as `https://reader.example.org` without a path or trailing slash. |
| `DATABASE_URL` | Private connection URI for the dedicated schema owner. |
| `SUPABASE_URL` | Project HTTPS URL without a trailing slash. |
| `SUPABASE_PUBLISHABLE_KEY` | Project publishable key used server-side to authenticate approved users. |
| `ALLOWED_USER_IDS` | Comma-separated Supabase Auth UUIDs. Map each to `MAKKI_USER_ID` or `GOUBA_USER_ID`. Removing a user and restarting removes app and overlay access. |
| `APP_KEY` | 32 cryptographically random bytes in 64 hex characters. Independent of database, auth and provider keys. |
| Provider settings and budgets | See [the Windows guide](../README.md). Leave paid testing disabled until the pilot explicitly requires it. |

Generate the application key directly into a password manager or secret manager. For a temporary PowerShell session this command keeps it in memory without printing it.

```powershell
$env:APP_KEY = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Back up the key separately. Changing it invalidates issued OBS tokens and requires re-encryption of existing provider connections with the old and new keys. Rotate an individual OBS link through Studio. Do not change the app key for routine streamer rotation.

6. For a future host build use `npm ci --omit=dev` followed by `npm start` with the production settings above. Production refuses incomplete core configuration. Sign-in exchanges email/password with Supabase over HTTPS, verifies the returned confirmed identity against the allowlist and creates a hashed application session capped at one hour. Reauthentication is required after expiry. Logout removes the local session immediately. Supabase changes alone may leave existing application sessions valid until expiry. Use the allowlist for immediate operator removal on restart.
7. Test a private staging origin with two distinct users, denied access for a third, separate overlays, link rotation, reconnect, service restarts, blocked content, budget exhaustion and the OBS checklist. Real PostgreSQL networking, Supabase credentials, TLS termination and cloud operations still require staging verification. Keep Ba9chich disabled.
8. Before collecting real donations, define a retention and deletion schedule. The current job history stores original messages and readings indefinitely for local review and deduplication. Usage totals and corrections also persist. Encrypt backups, control operator access, test restoration, and keep only the necessary payment identifiers when pruning old jobs. Never log request bodies, passwords, authorization headers, WebSocket payloads, query secrets or clipboard contents. Expose aggregate failures and queue age to operators without message text. Review provider data handling with streamers before sending any donor data.

## Delivery and failure behavior

- [Socket.IO middleware](https://socket.io/docs/v4/middlewares/) authenticates at connect and reconnect. The server verifies credentials again on incoming events. HTTP owner actions use the dashboard session. Browsers cannot claim rooms or submit a different owner. OBS secrets are generated from a server key and a random nonce. The store holds a digest and nonce. The fragment is stripped from the browser address, retained in tab storage for reload and sent in the socket authentication payload. The overlay has no dashboard controls. Keep the whole link private.
- At most one ready overlay plays per streamer. First ready wins. Others wait. On disconnect a standby can take future jobs. A private test goes only to its requesting dashboard socket. Pending overlay work waits for a ready player. A private test can run while an overlay is offline. When both are available, the worker takes the earliest pending job for that owner.
- Acceptance validates the destination, input lengths, message, enabled flag, blocked substrings, asset and inclusive threshold. Non-diamonds and empty messages receive a recorded skip. Jobs are durably inserted before 202 acknowledgement with a unique provider/recipient/payment key. Limit of 40 pending jobs per owner, 350 input characters, 700 speech characters, 12 KiB JSON and 3 MiB MP3 per clip. The backend allows up to four concurrent generation tasks with independent per-owner ordering. Playback wait does not occupy a generation slot.
- Settings and moderation are rechecked before paid generation. Conversion and speech have 10 s and 25 s deadlines. A 90 s playback acknowledgement deadline follows transmission. Unknown billing outcomes are never retried. The optional second converter runs only after a definitive OpenAI rate limit. Failed manual tests can emit a text alert. Approved donation errors stay on the dashboard. Browser errors, disconnect and skip stop active playback.
- Each Ba9chich approval uses the original owner-scoped receipt and saved models and voice. The unique job key prevents repeat approvals even on failure. Restart recovery marks pending paid approvals, pending private previews and all started jobs as failed to prevent unexpected charges and partial replay. Pending manual overlay tests stay queued.
- [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create/) uses a [strict JSON schema](https://developers.openai.com/api/docs/guides/structured-outputs), disabled response storage, no tools and bounded output. [Groq chat](https://console.groq.com/docs/api-reference) uses the GPT-OSS model's [low reasoning effort](https://console.groq.com/docs/reasoning). Both validate output. Automated checks reduce risk but cannot guarantee meaning, code-switching or safety. Review real conversion samples before public use.
- Whole-message results expire after five minutes, with a 256-entry bound keyed by owner, prompt, model, input and correction/settings version. Corrected phrases are durable per owner. The [ElevenLabs voice lookup](https://elevenlabs.io/docs/api-reference/voices/get) checks access first, with a 60-second, 128-entry owner/voice/model cache. Synthesis remains the final compatibility check. [v4 Turbo](https://elevenlabs.io/docs/eleven-api/guides/how-to/websockets/realtime-tdd) uses a fresh authenticated [dialogue WebSocket](https://elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket) per job, one voice, flush and close. Flash and Multilingual use [HTTP streaming](https://elevenlabs.io/docs/api-reference/text-to-speech/stream).
- The server sends validated MP3 frames to the chosen socket and keeps no replayable audio cache or public audio route. Media Source Extensions start playback while bytes arrive where supported. Other clients use a bounded in-memory Blob and wait for completion. An interrupted clip is lost by design. Manual resubmission uses a new ID and may incur another charge.
- Before adding instances, move process-local player selection, connection notifications, worker leases, admission and budget serialization into shared coordination. Today a single backend owns recovery and a single SQL connection. Do not run multiple replicas against the same database.
