# Persistence and free-hosting plan

## Selected primary storage: Supabase Free

The bot uses the existing Supabase project as the durable source of truth for:

- Encrypted, per-account Baileys authentication rows.
- Session ownership, lease records, online/offline history and lifecycle state.
- Per-account preferences, group settings, contacts and reminders.
- VIP access records and dashboard Chat Centre data.
- A private Storage bucket for saved media, generated images, bot assets and session-scoped sticker collections.

The application never relies on Render's local filesystem for WhatsApp credentials or durable user data. Auth rows are encrypted with `AUTH_ENCRYPTION_KEY` before they are written to Supabase. The service-role key and encryption key are server-only secrets and must never be placed in Vercel browser variables.

Current Supabase Free quotas shown on its pricing page are 500 MB database, 1 GB file storage, 5 GB egress and 5 GB cached egress. Free projects can pause after one week of inactivity and the Free plan does not include automatic database backups. Keep an encrypted off-platform backup and monitor usage; these limits are suitable for an early test deployment, not an unlimited production guarantee.

## Render Free limitations

The current Render Blueprint uses a Free web service and sets `MAX_SESSIONS=2` as a cautious initial capacity. Free web services spin down after 15 minutes without inbound HTTP requests or inbound WebSocket messages. A Baileys connection from the bot to WhatsApp is outbound, so it does not by itself guarantee that Render keeps the service awake. The next request can take about a minute to wake the service.

Render Free also has an ephemeral filesystem: local files are lost on restarts, redeploys and spin-down. Free web services cannot attach persistent disks, scale to multiple instances, or run background workers/cron jobs. Therefore:

- Do not save Baileys credentials to local disk.
- Do not claim always-online behavior on Render Free.
- Use Supabase for durable state and private object storage.
- Keep the session cap conservative and test memory with real paired accounts.
- For dependable 24/7 WhatsApp sessions, move the bot to an always-on host when a suitable budget is available.

Render Free Postgres is not selected as the primary database; its free database instances expire after 30 days and do not provide backups.

## Free persistent-disk candidate: Railway Free

Railway currently documents a no-credit-card Free plan with $5 of monthly usage credit, one 0.5 GB persistent volume, up to three services per project, and 0.5 GB RAM per service. Free container services sleep after 5–10 minutes without outbound traffic. Railway specifically notes that a bot holding an outbound WebSocket can keep the service awake, which makes it worth testing with Baileys; however, the $5 credit is a hard usage budget and services stop when it is exhausted. Railway Free has no region selection, so latency and WhatsApp connectivity must be measured. This is a candidate for a secondary/alternative bot host, not a guarantee of free 24/7 production.

For this project, keep encrypted Baileys credentials in Supabase as the source of truth even if a Railway volume is mounted. The volume can hold temporary files, logs, or a local cache, but must not become the only copy of auth credentials. Railway volumes persist across deploys/restarts; the Free plan volume is 0.5 GB. Configure a mount path such as `/data` in Railway and set `BOT_SERVER_ID`, `BOT_SERVER_REGION`, `BOT_SERVER_URL`, and the shared `BOT_CLUSTER_SECRET` in every host. The repository includes a Railway deployment config for build, start, health checks and restart-on-failure; create the Free volume in the Railway service's Volumes panel because the mount itself is an account-level service setting.

## Optional independent object backup: Backblaze B2

Backblaze B2 offers an S3-compatible object-storage API and advertises 10 GB of free storage with no credit card required to start. It is suitable as a second copy of user media, generated assets and encrypted backup archives. It is not a replacement for the transactional Supabase Postgres database or the live WhatsApp auth store.

When enabled, configure `B2_ENDPOINT`, `B2_REGION`, `B2_BUCKET`, `B2_KEY_ID`, and `B2_APPLICATION_KEY` as Render server-side secrets. Keep the bucket private and create a restricted application key for that bucket only. Do not place B2 keys in the dashboard or browser environment. If B2 is not configured, the bot continues using Supabase Storage only.

B2 is an optional independent copy; it does not by itself back up Supabase Postgres. Database exports must be encrypted and backed up separately. Free-tier quotas and availability can change, so monitor usage and verify restore procedures.

## Firebase decision

Firebase Firestore can be considered later for a separate document-oriented feature, but adding it now would duplicate session, ownership and reminder state already handled by Supabase. Firestore has a limited Spark free quota, but Firebase Cloud Storage for new default buckets requires the Blaze pay-as-you-go plan, so it is not selected as the no-card file-storage solution. Keep Supabase as the single source of truth until a measured need justifies another provider.

## Backup procedure

Supabase Free does not include automatic database backups. Before production use, export the Supabase database and Storage objects on a schedule, encrypt the export, keep at least one copy outside the Supabase project, and store `AUTH_ENCRYPTION_KEY` separately in a secure password manager. A database backup without the encryption key cannot restore WhatsApp sessions. Never commit `.env`, raw auth data, service-role keys or unencrypted backups to GitHub.

## Render idle mitigation and recovery

The bot cannot force Render Free to ignore its idle policy or restart itself while the platform has stopped the process. An external uptime monitor can request `GET /health` every 5 minutes to reset the inactivity timer while the service is reachable. UptimeRobot's Free plan currently includes 50 monitors and 5-minute checks without a credit card. A continuously pinged Render service uses about 720 instance-hours in a 30-day month (744 in a 31-day month), nearly the 750-hour workspace allowance; Render may still restart or suspend the service. Configure a Website monitor for the exact Render `/health` URL and enable email/push alerts. This is a workaround, not a guarantee. Treat this as a temporary best-effort workaround, not a production uptime guarantee. See [UptimeRobot Free](https://uptimerobot.com/free-uptime-monitoring/) and [Render Free service limits](https://render.com/docs/free). A scheduled request does not restore a stopped process without waking it; the first request causes the cold start.

The application now heartbeats server records to Supabase and can recover abandoned WhatsApp sessions by attempting to acquire their expired database leases. Session recovery remains safe because only one host can own a live lease. The owner API exposes `GET /api/dashboard/servers`, `GET /api/dashboard/servers/:serverId/sessions`, `GET /api/dashboard/servers/history`, and `GET /api/dashboard/servers/alerts`; `GET /api/countries` provides international country metadata for the pairing form. Multi-host pairing dispatch requires the same high-entropy `BOT_CLUSTER_SECRET` on all hosts and each host must publish a reachable HTTPS `BOT_SERVER_URL`.

After updating the repository, run the full `supabase-schema.sql` in the Supabase SQL Editor to create `bot_servers` and `bot_server_events` and add `server_id` to `bot_sessions`. Set `BOT_SERVER_URL` to the host's public HTTPS URL, `BOT_SERVER_REGION` to its region, and the same generated `BOT_CLUSTER_SECRET` on every host. The server list supports up to 500 returned host records (more can be stored; pagination can be added as needed).

## Scaling path

1. Start with one Render Free web service, Supabase Free and a two-session cap for integration testing only.
2. Measure RAM, reconnect stability, Supabase database/storage usage and message throughput with multiple accounts.
3. If the service sleeps or exceeds free quotas, move to an always-on service and a backup plan before adding more paired accounts.
4. Add a second storage provider only for a concrete need (for example, separate immutable backups), not as a second live source of truth.
