# WANNA-CRY THANXIEE v20.3.0 migration tracker

This is a live status document. The public menu contains 530 unique command names. All 530 now have concrete handlers and the runtime registry has no pending placeholder stubs. Provider-backed commands still require credentials and live integration testing.

| Area | Current source status |
|---|---|
| Main commands / help | Menu, all-menu, command counts, bot help, owner info, rules, terms and feedback handlers implemented |
| Group management | Group metadata, member/admin lists, subject/description, open/close, join approval and activity logs implemented; bot-side category/region/cover/verification labels are implemented; native group cover/category/region fields do not exist in WhatsApp |
| Mute centre | Indefinite/timed virtual mutes, queue/check, action and group mode implemented |
| Anti-link centre | Persistent allow/block policy, delete/warn/mute/kick actions and link history implemented |
| Anti-security / moderation | Anti-flood, anti-spam, anti-scam text heuristic, obfuscation/payload/spread filters, anti-raid, anti-leave alert, anti-edit/anti-delete text cache, anti-fake-name heuristic, anti-profile-name alerts, repeated-media detection, group metadata alerts, anti-webhook leak-pattern filter, optional image/sticker vision moderation, Google Safe Browsing URL checks and VirusTotal hash reputation lookup implemented; provider keys required |
| Reaction engine | Manual/automatic reactions, emoji rotation, target/filter, delay, rate limits and Reaction Booster presets implemented; advanced scheduling pending |
| Diagnostics | Health, session capacity, ping, command counts and recent command error log implemented; deeper system diagnostics pending |
| Anti-DM | Link/flood/repeated-message/content detection and optional automatic blocking implemented |
| AI assistant | Provider-neutral Responses text commands and group auto-translation use OpenRouter free model routing by default (quota-limited); optional OpenAI image generation can incur charges; vision moderation is disabled until an explicit model and data-terms review |
| Download centre | Provider-backed TikTok, Instagram, Facebook, X/Twitter, YouTube, Pinterest and Reddit handlers implemented via authorized Cobalt-compatible API; Threads, MediaFire and Google Drive require the documented extended provider; play/song require search credentials; provider config and rights review required |
| Media tools | Sharp image processing and FFmpeg-backed GIF/video/animated-sticker conversion handlers implemented; FFmpeg binary build and Render smoke test required; background removal is available through the optional remove.bg API key |
| Sticker tools | Basic sticker creation, text sticker, resize, animated sticker conversion, get/info, auto-sticker and bot-side collections/search implemented; native WhatsApp sticker-pack export remains unavailable |
| Fun / games | Trivia, tic-tac-toe, hangman, dice/coinflip/RPS and word/math challenges implemented |
| Search centre | Optional Brave Search, NewsAPI and OMDb integrations; other providers pending |
| Utilities | Core offline-safe utilities and selected public lookups implemented; remaining commands pending |
| Bot settings | Per-session prefix/mode/timezone/language, AFK, auto-read, auto-typing, auto-reply and auto-record presence implemented |
| Admin utilities | Admin checks/lists, notices/reports and group moderation controls implemented; remaining utilities pending |
| Owner/public utilities | Owner identity, feedback, suggestions, bug reports, ratings, support links and menu image controls implemented |
| Privacy / status | WhatsApp privacy controls, targeted Status publishing, Status mute/reply/react/info/view/save/download implemented with recent in-memory caching and private Supabase Storage |
| Contacts / chat management | Session-scoped contact cache, import/export/search/share/check, chat pin/mute/archive/clear/delete/read/unread/star/unstar and recent in-memory chat list implemented; durable message history, search/export/backup and durable chat list pending |
| Staff management | Bot-internal roles, permission labels, duty, activity and warning views implemented; these do not grant WhatsApp admin rights |
| Multi-user WhatsApp sessions | Per-account encrypted auth namespace, unique per-session lease owner, lease renewal, status history and configurable host capacity implemented in source; live multi-account test pending |
| Durable reminders | Session-scoped Supabase reminders, atomic due claiming, retries and delivery worker implemented in source; live SQL test pending |
| Public pairing | Public pairing API, one-time claim token, rate limiting and abandoned-pairing expiry implemented in source; live WhatsApp/CORS test pending |
| Owner session monitoring | Authenticated owner-only API and dashboard integration present in source; live test pending |
| Separate dashboard | Independent Vite/Vercel app exists outside the bot runtime; build and deployment test pending |
| Chat Centre | Independent dashboard feature/API work exists; full live integration test pending |

## Current registry and test snapshot

- 530 unique public catalogue commands across 53 sections.
- 637 full runtime command names.
- 637 concrete handlers and 0 pending handlers in the full registry.
- 530 public commands with concrete handlers; 0 public commands remain pending.
- 126 local automated tests pass.
- JavaScript syntax checks pass.
- Dependency installation timed out in this environment, so no real Baileys/Supabase runtime smoke test was possible.

## Release gates

1. Install dependencies successfully and produce a lockfile from the selected Node/npm toolchain.
2. Apply `supabase-schema.sql` to a staging Supabase project; verify RLS, encrypted auth rows, session leases, contacts, reminders, group settings and event history.
3. Pair at least two WhatsApp accounts; verify isolated credentials, simultaneous sessions, reconnect, pause/resume and duplicate-host exclusion.
4. Test owner/VIP permissions, public pairing rate limits, account claiming and session capacity behavior.
5. Test the bot on Render, including restarts, ephemeral filesystem behavior, memory use and the configured session cap.
6. Build and deploy the separate dashboard to Vercel; test authentication, CORS, pairing, session monitoring and Chat Centre APIs.
7. Configure and live-test the provider-backed security, social-media, music and media-conversion commands on the Render runtime. The 26 hidden/private Shadow Enforcement handlers and all 530 public handlers now have concrete implementations.


## Shadow Enforcement completion — 2026-12-25

The previously pending 26 hidden/private Shadow Enforcement handlers have been implemented in `src/commands/shadow-enforcement.js` and integrated into `src/commands/index.js`. They remain hidden and protected by the existing VIP/owner gates. Persistent case, watchlist, flags, trusted-user and group restriction data uses the session-scoped `bot_group_settings` store. Global restrictions are scoped to one paired bot account via the existing session settings store. Focused unit tests cover all 26 registrations, validation, case persistence, temporary/permanent ban enforcement, global ban/unban, risk scoring and confirmation-gated bulk moderation. See `SHADOW-ENFORCEMENT-OPERATIONS.md` for command syntax and limitations.
