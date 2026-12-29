# Command implementation audit — WANNA-CRY THANXIEE v20.3.0

## Current verified registry snapshot

- Public catalogue: **530 unique commands** across 53 sections.
- Full runtime registry: **637 command names**.
- Full registry with concrete handlers: **637**.
- Full registry still marked pending: **0**.
- Public catalogue with concrete handlers: **530**.
- Public catalogue still pending: **0**.
- Local automated tests: **136 passing**.

These are source-level registry/test results, not proof of live WhatsApp, Supabase or provider operation. The menu renderer still marks any future unfinished handler with `〔PENDING〕`; there are currently none.

## Implemented feature groups

- Multi-user Baileys sessions with account-scoped encrypted credentials, unique per-open lease owners, database leases, lease renewal and session lifecycle records.
- Public pairing with one-time claim tokens, rate limiting, account linking and abandoned-pairing expiry.
- Per-account prefix, public/private mode, timezone, language, auto-read, auto-typing, auto-reply, auto-sticker and AFK preferences.
- Per-account durable Supabase reminders with atomic due-claim RPC, retries, cancellation and session worker delivery.
- Per-group anti-link actions, allow/blocked domains, link scanning/history, virtual mute, timed mute, mute queue and mute action settings.
- Per-group anti-flood, anti-spam, anti-sticker/video/photo/audio/document/media/forward/view-once/bad-word and scam-text heuristics.
- Anti-fake-name heuristic, repeated-media detection, group metadata-change alerts, contact profile-name alerts, anti-raid, anti-leave-flood and anti-edit/anti-delete text-cache handling. These are heuristics/alerts, not identity or malware certification.
- Optional provider-neutral AI vision moderation for explicit images/stickers. It is OFF by default and requires both `AI_API_KEY` and an explicitly configured `AI_VISION_MODEL`; scans images/stickers only (not videos), and fails open if the provider is unavailable. Review provider data terms before sending WhatsApp media to external vision services. It deletes the message and removes the sender only when the bot has admin rights.
- Bot-internal staff roles, permission labels, duty status and staff activity records. These do not grant WhatsApp administrator privileges.
- Automatic reaction rotation with delay/rate limits, Reaction Booster presets, manual reactions, polls and safe chat pin/mute/archive/clear/delete/read/unread/star/unstar controls.
- WhatsApp account privacy settings, profile About updates, targeted Status posting, Status mute/reply/react/info/view/save/download, persistent contact import/export/search/share/check, group information, group admin/member lists, group JSON backups and bot-side category/region/cover/verification labels.
- Sharp-based image compression, enhancement, crop, resize, blur, pixelate, invert, flip, rotate, sharpen, grayscale and circular crop; basic sticker creation, text stickers, auto-sticker, private bot-side sticker collections, sticker info/get/resize, QR image reading and group avatar updates.
- Optional OpenRouter-compatible Responses text commands and group auto-translation can use the free `openrouter/free` router (currently quota-limited). Optional image generation remains a separate OpenAI feature and can incur charges. AI vision is opt-in only.
- Optional Brave Search, NewsAPI and OMDb lookups; each requires its own provider key.
- Utilities, calculators, converters, Harare time/date, trivia, tic-tac-toe, hangman, text styling, bot information/feedback, menu-image controls and other offline-safe helpers.
- Private Supabase Storage adapter for session-scoped files/assets, with optional Backblaze B2 S3-compatible mirror/fallback for a second object copy.

## Provider configuration and external release dependencies

All **26 hidden/private Shadow Enforcement handlers** now have concrete implementations and remain hidden behind VIP/owner checks. They use the existing session-scoped Supabase group-settings store and include persistent case files, reports, investigations, watchlists, flags, risk summaries, trust controls, temporary/permanent restrictions, group/session-level deny lists, bounded bulk moderation, enforcement actions, amnesty and JSON exports. Eleven focused tests cover registration, persistence, validation, ban enforcement, global restrictions, private case delivery and confirmation-gated bulk moderation.

The final **27 public catalogue handlers** are now registered as concrete implementations. The full registry has no placeholder stubs. Their exact capabilities and external requirements are documented in `ADVANCED-MEDIA-SECURITY-SETUP.md`.

Important provider/runtime dependencies:

- Google Safe Browsing URL reputation requires `GOOGLE_SAFE_BROWSING_API_KEY`; VirusTotal hash reputation requires `VIRUSTOTAL_API_KEY`. Private files are not uploaded.
- TikTok, Instagram, Facebook, X/Twitter, YouTube, Pinterest and Reddit downloads use an authorized Cobalt-compatible API configured through `MEDIA_PROVIDER_URL`. Cobalt does not offer a public pre-hosted API for arbitrary third-party use; self-host an instance or obtain permission.
- Threads, MediaFire and Google Drive downloads require a configured custom adapter at `MEDIA_EXTENDED_PROVIDER_URL` implementing the documented contract.
- `play` / `song` need `YOUTUBE_API_KEY` or `BRAVE_SEARCH_API_KEY` plus the media provider. `spotify` returns metadata only and does not download copyrighted audio.
- GIF/video/animated-sticker conversion uses the `ffmpeg-static` production dependency and must be smoke-tested on Render.
- `antiwebhook` detects known webhook URL/token leaks in group text; it is not an external webhook firewall.

All these commands fail safely and explain missing configuration rather than returning fake success messages.

## Test and deployment limits

- `npm run check` passes.
- `npm test` passes **126 local source/contract tests**.
- Dependency installation and the production FFmpeg binary have not yet been verified in this environment; therefore the real Baileys/Supabase runtime and Sharp/FFmpeg processing pipelines have not been loaded here.
- No live WhatsApp pairing, live Supabase SQL execution, Backblaze credentials/restore test, Render deployment, GitHub push or Vercel deployment has been performed.
- Apply `supabase-schema.sql` to a disposable Supabase project and test with disposable WhatsApp accounts before production use.

## Code protection and release build

- The source repository should be private. Obfuscation does not prevent a determined reverse-engineer from recovering JavaScript logic.
- `npm run build:release` copies `src/` to `dist/src/`, obfuscates the copied JavaScript, syntax-checks each output file, and writes a SHA-256 release manifest.
- Source maps are disabled; the original `src/` remains the readable development source and `dist/` is ignored by Git.
- Render builds the obfuscated release artifact and starts `dist/src/index.js`; `npm start` is therefore intended for a completed release build. Use `npm run start:dev` for local source development.
- The release obfuscation build itself still requires a successful dependency install and CI/Render build. CI and Render must pass the build step before release.
