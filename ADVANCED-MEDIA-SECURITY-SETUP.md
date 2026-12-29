# Advanced media and security commands — v20.3.0

This module replaces the final 27 public placeholder handlers. All 530 public catalogue names now resolve to concrete handlers. A concrete handler may still require an external provider or provider credentials; that is shown below and must not be confused with an end-to-end production test.

## Security checks

- `antivirus`, `antimalware`, `antiphishing`, `antiviruscheck` accept a public HTTPS URL and query Google Safe Browsing. They can also reply to a WhatsApp media/document message and query its SHA-256 against VirusTotal's existing file reputation.
- The bot does **not** upload replied-to private files to VirusTotal. A hash lookup still sends the SHA-256 indicator to VirusTotal, and VirusTotal says queried indicators may be added to its community dataset; do not use this on confidential files. An unknown hash result is reported as unknown, not safe.
- Configure `GOOGLE_SAFE_BROWSING_API_KEY` and/or `VIRUSTOTAL_API_KEY` on the bot host. Google Safe Browsing's standard API is documented for non-commercial use; commercial use should use Google's Web Risk product instead.
- `antiwebhook on|off [delete|warn|mute]` is group-admin controlled and persisted per paired account/group. It detects known exposed Discord/Slack/Telegram webhook URL patterns and token-shaped strings. It is a heuristic leak filter, not a webhook firewall, and it cannot rotate secrets. Rotate any exposed token immediately. The bot must be a group admin for deletion to work.

## Social media and music

### Cobalt-compatible provider

Configure `MEDIA_PROVIDER_URL` to an authorized, self-hosted Cobalt API endpoint. Optionally set `MEDIA_PROVIDER_TOKEN` and `MEDIA_PROVIDER_AUTH_SCHEME` to the authentication scheme assigned by that instance. The implementation only enables Cobalt-compatible routes for TikTok, Instagram, Facebook, X/Twitter, YouTube, Pinterest and Reddit.

Cobalt's maintainers state that there is no public pre-hosted API intended for third-party projects; host your own instance or obtain explicit permission from an instance owner. Do not assume `api.cobalt.tools` is a free public endpoint. Configure `MEDIA_ALLOWED_DOWNLOAD_HOSTS` as a comma-separated allowlist of CDN hostnames returned by your provider. The bot rejects non-HTTPS, local/private-looking, unapproved-host, oversized and unsupported media responses.

### Extended provider contract

`threads`, `mediafire`, and `gdrive` use `MEDIA_EXTENDED_PROVIDER_URL`. The configured HTTPS endpoint must accept:

```json
{
  "platform": "threads | mediafire | gdrive",
  "url": "https://source.example/item",
  "mode": "auto"
}
```

It must return JSON:

```json
{
  "status": "success",
  "downloadUrl": "https://approved-cdn.example/file.mp4",
  "mimeType": "video/mp4",
  "filename": "download.mp4"
}
```

The bot sends a Bearer token from `MEDIA_EXTENDED_PROVIDER_TOKEN` if configured. The download hostname must be the provider hostname or appear in `MEDIA_ALLOWED_DOWNLOAD_HOSTS`. Responses are capped at 24 MB and accepted MIME types are restricted to common video/audio/image formats. The endpoint is your integration; no unconfigured third-party downloader is silently substituted.

### Music commands

- `play` and `song` search YouTube using `YOUTUBE_API_KEY`, or `BRAVE_SEARCH_API_KEY` as a fallback, then request audio mode from the configured Cobalt-compatible provider.
- `ytmp3` and `ytmp4` require the configured Cobalt-compatible provider.
- `spotify` returns Spotify oEmbed metadata and the source link only; it does not download Spotify audio.

### Media conversion

`stickergif`, `toanimation`, `tovideo`, and `togif` use `ffmpeg-static`, included as a production dependency, with `FFMPEG_PATH` available as an override. Inputs are capped at 15 MB; output is limited to 500 KB for animated stickers and 10 MB for video/GIF output. Conversions are time-limited and temporary files are deleted after processing. The actual FFmpeg binary still needs to be installed by the production dependency build and tested on the target Render runtime.

## Commands and examples

```text
.antivirus https://example.com
.antiphishing https://example.com/login
.antiviruscheck                 # reply to a file to check its SHA-256 reputation
.antiwebhook on delete          # group admin; bot must be admin
.play artist - song title
.song artist - song title
.youtube https://www.youtube.com/watch?v=...
.ytmp3 https://www.youtube.com/watch?v=...
.ytmp4 https://www.youtube.com/watch?v=...
.tiktok https://www.tiktok.com/...
.instagram https://www.instagram.com/reel/...
.facebook https://www.facebook.com/...
.twitter https://x.com/...
.pinterest https://www.pinterest.com/...
.reddit https://www.reddit.com/...
.spotify https://open.spotify.com/track/...
.stickergif                   # reply to a GIF/video
.toanimation                  # reply to an image/GIF/video
.tovideo                      # reply to an animated sticker/GIF
.togif                        # reply to image/video/animated sticker
```

## Release gates

Before production, set the provider variables that match the commands you intend to advertise, run `npm install --include=dev`, `npm run check`, `npm test`, and `npm run build:release`, then verify the built FFmpeg binary and provider downloads on Render with test content. Live WhatsApp, Google Safe Browsing, VirusTotal, provider quotas, and conversion output have not been tested by local unit tests alone.
