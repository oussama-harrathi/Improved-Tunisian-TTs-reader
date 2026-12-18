# Sout private beta

The Windows check is ready. The Linux release is prepared locally. No public host, provider call or real payment is needed to start.

## One final checklist

- [ ] **Try the browser first.** Run the PowerShell command below from any directory. It uses bundled Node 24, disposable rooms, fresh loopback ports and a read-only copy of Makki’s saved settings. Leave other servers running. No OBS, account creation, tunnel or real payment is required. Only the aggregate spending counters persist.

```powershell
& 'C:\Users\harra\Desktop\Improved-Tunisian-TTs-reader\Sout-Off-Air.cmd'
```

- [ ] **Listen once.** Select Makki. Check the voice, inclusive minimum of 10 or less, GPT-5.4 mini and ElevenLabs v4 Turbo. Open the player, click **Enable audio** if prompted and leave that single tab unmuted. Return to Studio and create the fresh 10-Diamond sample. It must stay pending without charge. The local launcher can use existing provider keys for this sample even when the ordinary server is disabled. Only confirm **Approve & play** if you accept real charges. Listen for one Tunisian sentence, including the number and “bro”. Click **Refresh & check for replay**. Expect one send, silence after refresh and zero Gouba deliveries. Confirm what you heard, then **End test & exit**. A completed player event alone cannot establish audible success.
- [ ] **Check costs.** Before exiting, open Measurements. Match the payment, returned model, request or response ID and token counts against your provider dashboards. Token cost estimates use returned usage. Reservations cover generation limits. Check actual ElevenLabs usage separately. A cache hit or correction can skip conversion. Never paste secrets into chat.
- [ ] **Prepare one dedicated VPS.** Use an always-on Debian or Ubuntu host with systemd, SSH, Node 24.14+ in the 24 series at `/usr/bin/node`, npm, curl, tar, util-linux, [Caddy 2.11](https://caddyserver.com/docs/install) and PostgreSQL client tools compatible with your Supabase server. The installer takes over `/etc/caddy/Caddyfile`. Use an otherwise unused host. Point two DNS names at the VPS, with AAAA only for working IPv6. Allow public TCP 80/443 and restrict SSH to administrators. Keep 3000/3101 private. Caddy and Node must share the same loopback interface.
- [ ] **Set up Supabase.** Create one private project. In [Auth settings](https://supabase.com/docs/guides/auth/general-configuration) enable email/password, require confirmation and disable public signups and anonymous login. Under Authentication → Users → Add user, create separate Makki and Gouba accounts with distinct passwords delivered privately. Confirm ownership of each email before confirming the user. Record each [user UUID](https://supabase.com/docs/guides/auth/users), project HTTPS URL and publishable key. Never use a service-role key. Check both email confirmations.
- [ ] **Prepare PostgreSQL once.** On a new project run the following in a private admin `psql` session. The password prompt keeps it out of SQL history. Keep `reader` out of the Data API exposed schemas. Use the [session pooler or direct connection](https://supabase.com/docs/guides/database/connecting-to-postgres) on 5432, with a percent-encoded password and no URI query options. For the pooler use `reader_backend.PROJECT_REF` as username. Verify TLS and provide the trusted database CA if needed. Enable backups and rehearse a restore.

```sql
CREATE ROLE reader_backend LOGIN NOINHERIT;
\password reader_backend
GRANT reader_backend TO postgres;
GRANT CONNECT ON DATABASE postgres TO reader_backend;
CREATE SCHEMA reader AUTHORIZATION reader_backend;
REVOKE ALL ON SCHEMA reader FROM PUBLIC, anon, authenticated;
```

- [ ] **Prepare the release and secrets.** From this checkout run `.\.tools\node-v24.24.0-win-x64\node.exe scripts\bundle.js` and transfer only `sout-beta.tar.gz` over SSH. Extract into a fresh private directory. As root create `/etc/sout`, install `deploy/production.env.example` as `/etc/sout/production.env` with owner root and mode 0600, then edit privately. Fill both HTTPS origins, database URI, Supabase settings, named UUIDs and the same two IDs comma-separated in `ALLOWED_USER_IDS`. Generate `APP_KEY` once as 32 random bytes in 64 hex digits. Back it up separately. Keep the key stable across releases. A mounted CA must be readable by the service user.
- [ ] **Start with paid mode off.** Leave `ALLOW_PAID_TESTS=no`. For later speech, supply restricted OpenAI and ElevenLabs API credentials, model access, authorized voice IDs, conservative positive price estimates and provider-side caps. Verify the [commercial terms](https://elevenlabs.io/terms-of-use), plan, voice rights and consent for monetized streams. Set a retention policy for private messages and backups. Only enable paid mode deliberately and rerun the deployment entry point.
- [ ] **Deploy from the extracted directory.** The same command installs or updates one systemd worker, checks configuration, migrates the private schema, and probes both public routes through Caddy. It needs no copied local database. A Linux deployment and public certificate validation still need this host.

```bash
sudo bash deploy/beta.sh deploy
```

- [ ] **Check hosted isolation.** Sign in separately using two browser profiles. In each, save Voice & filters, open one player and use Connect Ba9chich to create that room’s stable URL. Keep both links private. A dashboard session lasts up to one hour. Reauthenticate when prompted. The player has a separate revocable link. For removal, remove the UUID from the allowlist, clear its named entry and restart the service. Rotate exposed links immediately.
- [ ] **Optional real delivery.** Enable the webhook in Ba9chich, paste that streamer's URL and save. Use Watch for delivery and the 1-Diamond simulator or wait for a legitimate payment. Reused `-2` stays duplicated. Verify ID, amount and message directly in Ba9chich before approving an eligible first receipt. The signature header remains unverified. Confirm one reading in the intended room, no repeat after refresh and silence in the other room. A streamer with OBS can check recording later.

## Operations

For preflight alone use `sudo bash deploy/beta.sh check`. Check `systemctl status sout caddy` and dashboard `/healthz` and `/readyz`. To restart use `sudo systemctl restart sout`. Updates take a private schema dump under `/opt/sout/backups`. Keep encrypted off-host backups. Roll back with `sudo bash deploy/beta.sh rollback` and a compatible private environment. Stop ingress and the worker before any data restore. Reconcile IDs, final decisions and reservations since the snapshot before resuming. Never retry a potentially charged job. See [hosting details](HOSTING.md).
