# WANNA-CRY THANXIEE — provider configuration guide

This project is prepared to use free/open-source providers where a practical and authorized option exists. "Free" does not mean unlimited or guaranteed uptime. Keep all keys in Render Environment or a private local `.env`; never commit `.env`.

## Recommended starting configuration

### AI text + vision: OpenRouter free models

1. Create an account and an API key at https://openrouter.ai/keys.
2. Configure `AI_PROVIDER=openrouter`, `AI_BASE_URL=https://openrouter.ai/api/v1`, and `AI_API_KEY`.
3. For text use `AI_MODEL=openrouter/free`; this routes to a currently available free model.
4. Leave `AI_VISION_MODEL` blank by default. Image moderation sends WhatsApp photos to an external model provider; only set a vision model after reviewing its data terms and obtaining the appropriate group/user notice or consent. OpenRouter's current free Nemotron vision endpoint explicitly warns against uploading confidential or personal information, including faces. If you choose to use it anyway, set `AI_VISION_MODEL=nvidia/nemotron-3.5-super-vl:free` knowingly.
5. `AI_API_KEY` is used for bot AI text commands, dashboard assistant and translations. Vision is disabled unless `AI_VISION_MODEL` is explicitly configured. `OPENAI_API_KEY` is separate and is only retained for the optional image-generation tool.

OpenRouter currently documents a free-tier ceiling of 20 requests/minute and 50 requests/day for free model variants on accounts that have not purchased credits. Free model capacity, provider availability and model IDs can change. Keep `AI_MODEL` and `AI_VISION_MODEL` configurable. The `openrouter/free` router is restricted to free models unless you explicitly change configuration. Do not add paid fallbacks if you want to keep inference free. The free multimodal Nemotron endpoint has separate data-handling terms and warns against personal data; do not use it for private WhatsApp photos without reviewing those terms.

### Google Gemini (alternative AI provider)

Gemini can be selected instead of OpenRouter. Create an API key in [Google AI Studio](https://aistudio.google.com/app/apikey), then add it as the secret `GEMINI_API_KEY` in Render. Set:

- `AI_PROVIDER=gemini`
- `GEMINI_API_KEY` = your private Google AI Studio key
- `GEMINI_MODEL=gemini-3.8-flash` (or another model available to your key)
- `GEMINI_VISION_MODEL` = optional vision-capable model ID; leave blank to keep image moderation disabled

The adapter calls Google's Gemini `generateContent` REST API directly, supports text and base64 WhatsApp image inputs, and keeps vision opt-in. Google's current documentation recommends the newer Interactions API for new builds, while `generateContent` remains supported; this project uses `generateContent` for compatibility with its existing request interface. When Gemini is selected, `GEMINI_API_KEY` takes priority over any retained `AI_API_KEY`; `GEMINI_MODEL` and `GEMINI_VISION_MODEL` take priority over the generic model variables. The default OpenRouter `AI_BASE_URL` is ignored for Gemini, so switching `AI_PROVIDER` is sufficient; you do not need to replace the OpenRouter URL or key. To switch back, set `AI_PROVIDER=openrouter` and restore the OpenRouter URL/key/model values. Gemini usage and free-tier availability depend on Google's current model, region and account limits; check Google AI Studio before relying on it for production traffic. Do not send private WhatsApp images to an external AI provider without appropriate notice and consent.
### Media downloads: self-hosted Cobalt

Cobalt is open-source software, but its maintainers say there is no shared public pre-hosted API intended for third-party integrations. The safe free-software path is to deploy your own authorized Cobalt instance, then set `MEDIA_PROVIDER_URL`, optional `MEDIA_PROVIDER_TOKEN`, and `MEDIA_ALLOWED_DOWNLOAD_HOSTS`. Hosting still consumes compute/bandwidth; a free host may sleep, throttle, or reject large media. Never use an untrusted public downloader endpoint.

The bot's built-in Cobalt adapter covers TikTok, Instagram, Facebook, X/Twitter, YouTube, Pinterest and Reddit. Threads, MediaFire and Google Drive remain disabled until an authorized endpoint implementing the extended provider contract is configured in `MEDIA_EXTENDED_PROVIDER_URL`.

Spotify is metadata/link preview only; the bot does not download Spotify audio. `.play` and `.song` use YouTube Data API if `YOUTUBE_API_KEY` is present, otherwise Brave Search if configured, then require the configured media provider for audio retrieval.

### URL / file reputation

- Google Safe Browsing: `GOOGLE_SAFE_BROWSING_API_KEY`. Google's standard Safe Browsing API is free but explicitly for non-commercial use. Revenue-generating/commercial deployments should use Google Web Risk and review its pricing/terms.
- VirusTotal: `VIRUSTOTAL_API_KEY`. The public API is rate-limited. Hash-only lookups do not upload the file, but they disclose the SHA-256 indicator to VirusTotal; never use for confidential files.

## Pairing code — THANXIEE

`PAIRING_CODE=THANXIEE` is set as the requested default. It is exactly eight alphanumeric characters. The bot passes this value to `sock.requestPairingCode(phoneNumber, requestedCode)` and verifies that the returned code matches exactly. If the installed Baileys build ignores or rejects custom pairing codes, the API fails closed rather than showing a different random code. Important: the upstream Baileys pairing guide describes the returned code as an 8-digit string and documents `requestPairingCode(phoneNumber)`; it does not document a custom alphanumeric-code overload. `THANXIEE` is alphanumeric, so stock upstream compatibility is not proven and may require a custom-code-capable Baileys fork. The current runtime tries the custom overload and fails closed if the library returns a different code. Verify against the exact installed package and a disposable WhatsApp account before release; do not silently change this value.

## Render environment checklist

Required: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_ENCRYPTION_KEY`, `VIP_CODE_PEPPER`, `OWNER_NUMBER`, `OWNER_AUTH_USER_IDS`, `DASHBOARD_ORIGIN`, `PAIRING_CODE`.

Recommended optional AI: `AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_VISION_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_VISION_MODEL`, `AI_REQUEST_TIMEOUT_MS`.

Optional media: `MEDIA_PROVIDER_URL`, `MEDIA_PROVIDER_TOKEN`, `MEDIA_PROVIDER_AUTH_SCHEME`, `MEDIA_ALLOWED_DOWNLOAD_HOSTS`, and `YOUTUBE_API_KEY`.

Optional security: `GOOGLE_SAFE_BROWSING_API_KEY`, `VIRUSTOTAL_API_KEY`.

After adding keys, run `/health`, `npm run check`, `npm test`, a real pairing test, a text AI test, a vision test with non-sensitive sample content, and a small permitted public-media download. Check provider usage dashboards after tests.
