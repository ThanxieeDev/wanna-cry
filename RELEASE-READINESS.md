# WANNA-CRY THANXIEE v20.3.0 — release readiness

## Source implementation

- [x] 530 unique public catalogue commands have concrete handlers.
- [x] 637 runtime command names have concrete handlers; zero placeholder stubs remain.
- [x] 26 hidden/private Shadow Enforcement handlers remain hidden and permission-gated.
- [x] New provider-backed security, media download, music and conversion handlers are registered.
- [x] Provider download hosts, HTTPS URLs, file types, response sizes and request rates are constrained.
- [x] Private media is not uploaded to VirusTotal; only SHA-256 reputation is queried, with a warning that the hash itself is shared with VirusTotal.
- [x] Anti-webhook text leak detection is wired into incoming group moderation.
- [x] FFmpeg conversion handler has unit coverage for command construction and message delivery.
- [x] Provider-neutral AI Responses adapter supports OpenRouter-compatible endpoints for bot text AI, dashboard assistant, translation and optional vision.
- [x] `.env.example`, Render Blueprint and provider setup guide are prepared; `PAIRING_CODE=THANXIEE` is set as the required default and mismatched codes fail closed.
- [x] JavaScript syntax checks pass.
- [x] Local automated suite passes: 136 tests.

## Not yet release-cleared

- [ ] Install all production and development dependencies successfully. The install attempt in this environment timed out; `node_modules/` and `package-lock.json` are absent.
- [ ] Generate and commit a `package-lock.json` from the selected Node 24/npm toolchain so installs are deterministic.
- [ ] Run `npm run build:release` and inspect the generated obfuscated `dist/` tree and release manifest.
- [ ] Confirm `ffmpeg-static` installs and its executable runs on Render Linux; smoke-test GIF, animated WebP sticker and MP4 output using test media.
- [ ] Configure OpenRouter free AI key and test text requests; the free tier has strict quotas and model availability can change.
- [ ] Decide whether to enable AI image moderation. It is disabled by default because sending WhatsApp images to an external free vision provider can disclose personal data.
- [ ] Verify that the exact pinned Baileys package and WhatsApp accept custom alphanumeric pairing code `THANXIEE`. Upstream Baileys docs describe an 8-digit code and do not document the custom-code overload; a compatible fork may be required. Run a disposable real-phone pairing test and confirm the phone accepts the exact string.
- [ ] Configure Google Safe Browsing / VirusTotal credentials if security reputation commands are to be active.
- [ ] Deploy an authorized Cobalt-compatible provider and set `MEDIA_PROVIDER_URL` plus its permitted CDN hostnames. Cobalt is open source, but the project says it has no shared pre-hosted API for arbitrary third-party use; self-hosting still requires compute and bandwidth.
- [ ] Implement/deploy the custom extended-provider service for Threads, MediaFire and Google Drive, then set `MEDIA_EXTENDED_PROVIDER_URL` and the download host allowlist.
- [ ] Set `YOUTUBE_API_KEY` or `BRAVE_SEARCH_API_KEY` for `play` and `song` search.
- [ ] Apply `supabase-schema.sql` to staging and verify every table/RPC/RLS policy with disposable accounts.
- [ ] Pair two disposable WhatsApp accounts and verify session isolation, leases, reconnect, pause/resume and capacity limits.
- [ ] Run a Render staging deploy, health check, restart test, memory check and real WhatsApp send/receive test.
- [ ] Build/deploy the separate dashboard to Vercel and test its auth/CORS/pairing/session/Chat Centre flows independently.

## Release decision

**Not production-release-ready yet.** The command source and local test suite are complete, but external providers, the dependency lock/install, obfuscated build, Supabase staging, live WhatsApp sessions, Render smoke tests and the separate dashboard deployment have not been verified. Do not announce 24/7 uptime on Render Free; free services can sleep and local files are ephemeral.
