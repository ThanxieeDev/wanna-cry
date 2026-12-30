'use strict';

const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { isIP } = require('node:net');
const execFileAsync = promisify(execFile);

const MAX_DOWNLOAD = 24 * 1024 * 1024;
const MAX_SCAN_FILE = 15 * 1024 * 1024;
const PLATFORM_HOSTS = {
  tiktok: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com', 'fb.watch', 'm.facebook.com'],
  twitter: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 't.co'],
  youtube: ['youtube.com', 'www.youtube.com', 'youtu.be', 'm.youtube.com', 'music.youtube.com'],
  pinterest: ['pinterest.com', 'www.pinterest.com', 'pin.it'],
  reddit: ['reddit.com', 'www.reddit.com', 'redd.it', 'v.redd.it'],
  threads: ['threads.net', 'www.threads.net'],
  mediafire: ['mediafire.com', 'www.mediafire.com'],
  gdrive: ['drive.google.com', 'docs.google.com'],
  spotify: ['open.spotify.com', 'spotify.link']
};
const COBALT_SUPPORTED = new Set(['tiktok', 'instagram', 'facebook', 'twitter', 'youtube', 'pinterest', 'reddit']);

function isNonPublicIp(host) {
  const value = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  const family = isIP(value);
  if (family === 4) {
    const [a, b] = value.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19));
  }
  if (family === 6) {
    if (value === '::' || value === '::1' || /^(fc|fd|fe[89ab]|ff)/i.test(value)) return true;
    if (value.startsWith('::ffff:')) return isNonPublicIp(value.slice(7));
  }
  return false;
}

function safePublicHttps(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || isNonPublicIp(host)) return null;
    return url;
  } catch { return null; }
}

function isHostAllowed(host, allowed) {
  const value = String(host || '').toLowerCase();
  return allowed.some(domain => value === domain || value.endsWith(`.${domain}`));
}

function getUrlFromContext(ctx) {
  const raw = ctx.args.join(' ').trim();
  const match = raw.match(/https:\/\/[^\s<>]+/i);
  return match?.[0] || '';
}

function webhookLeak(text) {
  const value = String(text || '');
  return /https?:\/\/(?:discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9._-]{20,}|hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}|api\.telegram\.org\/bot\d{6,}:[A-Za-z0-9_-]{20,}\/)/i.test(value)
    || /(?:webhook|bot)[-_ ]?(?:token|secret)\s*[:=]\s*[A-Za-z0-9._-]{24,}/i.test(value);
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(15_000), redirect: 'error' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error?.message || `Provider returned ${response.status}`);
  return data;
}

function installAdvancedMediaSecurity({ sock, runtime, register, commands }) {
  const sendText = (ctx, text) => ctx.reply(text);
  function allowRate(ctx, bucket, limit = 5) {
    runtime.advancedMediaRate ||= new Map();
    const sender = String(ctx.sender || ctx.chat || 'unknown');
    const key = `${bucket}:${sender}`;
    const now = Date.now();
    const recent = (runtime.advancedMediaRate.get(key) || []).filter(at => now - at < 60_000);
    if (recent.length >= limit) return false;
    recent.push(now);
    runtime.advancedMediaRate.set(key, recent);
    if (runtime.advancedMediaRate.size > 2000) {
      for (const [storedKey, times] of runtime.advancedMediaRate) if (!times.length || now - times.at(-1) > 120_000) runtime.advancedMediaRate.delete(storedKey);
    }
    return true;
  }

  async function safeBrowsing(urls) {
    const key = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
    if (!key) throw new Error('Google Safe Browsing is not configured.');
    const unique = [...new Set(urls)].slice(0, 10);
    const data = await fetchJson(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client: { clientId: 'wanna-cry-thanxiee', clientVersion: '20.3.0' },
        threatInfo: {
          threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
          platformTypes: ['ANY_PLATFORM'], threatEntryTypes: ['URL'], entries: unique.map(url => ({ url }))
        }
      })
    });
    return Array.isArray(data.matches) ? data.matches : [];
  }

  async function virusTotalHash(buffer) {
    const key = process.env.VIRUSTOTAL_API_KEY;
    if (!key) throw new Error('VirusTotal is not configured.');
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_SCAN_FILE) throw new Error('Reply to a file smaller than 15 MB.');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const response = await fetch(`https://www.virustotal.com/api/v3/files/${sha256}`, { headers: { 'x-apikey': key }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (response.status === 404) return { sha256, stats: {}, found: false };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || `VirusTotal returned ${response.status}`);
    const stats = data.data?.attributes?.last_analysis_stats || {};
    return { sha256, stats, found: Boolean(data.data?.id) };
  }

  async function runSecurityScan(ctx, mode) {
    if (!allowRate(ctx, 'security-scan', 4)) return sendText(ctx, 'Security scan rate limit reached. Try again in one minute.');
    const rawUrl = getUrlFromContext(ctx);
    if (rawUrl) {
      const parsed = safePublicHttps(rawUrl);
      if (!parsed) return sendText(ctx, 'Only valid public HTTPS URLs can be checked.');
      try {
        const matches = await safeBrowsing([parsed.toString()]);
        if (matches.length) return sendText(ctx, `THREAT DETECTED\nURL: ${parsed.hostname}\nThreat: ${matches[0].threatType || 'Known unsafe URL'}\nSource: Google Safe Browsing`);
        return sendText(ctx, `No match was returned by Google Safe Browsing for ${parsed.hostname}. This is not a guarantee that the site is safe.`);
      } catch (error) {
        return sendText(ctx, `${error.message.includes('not configured') ? error.message : 'URL reputation check is temporarily unavailable.'} Add GOOGLE_SAFE_BROWSING_API_KEY to enable URL checks.`);
      }
    }
    if (!ctx.quotedMessage || !runtime.getMedia) return sendText(ctx, `Usage: ${runtime.prefix}${mode} https://example.com or reply to a file.`);
    let media;
    try { media = await runtime.getMedia(ctx, ['image', 'sticker', 'video', 'audio', 'document']); }
    catch { return sendText(ctx, 'Could not retrieve the replied-to file.'); }
    if (!media) return sendText(ctx, 'Reply to an image, sticker, video, audio or document to check its file hash.');
    try {
      const result = await virusTotalHash(media.buffer);
      const stats = result.stats;
      return sendText(ctx, `FILE REPUTATION LOOKUP\nSHA-256: ${result.sha256}\nMalicious: ${stats.malicious || 0}\nSuspicious: ${stats.suspicious || 0}\nHarmless: ${stats.harmless || 0}\nUndetected: ${stats.undetected || 0}\n
${result.found ? 'Existing VirusTotal reputation found.' : 'No existing reputation found.'}\nNo private file was uploaded, but VirusTotal receives this SHA-256 hash and may add the indicator to its dataset. Do not use this for confidential files. An unknown result does not mean the file is safe.`);
    } catch (error) {
      return sendText(ctx, error.message.includes('not configured') ? error.message : 'VirusTotal hash reputation is unavailable. Add VIRUSTOTAL_API_KEY; files are not uploaded by this command.');
    }
  }

  for (const name of ['antivirus', 'antimalware', 'antiphishing', 'antiviruscheck']) {
    register(name, 'Check a public URL with Google Safe Browsing or look up a replied-to file hash with VirusTotal (no file upload)', async ctx => runSecurityScan(ctx, name));
  }

  register('antiwebhook', 'Block exposed webhook URLs and bot-token leaks in this group', async ctx => {
    if (!ctx.isGroup) return sendText(ctx, 'This command only works in groups.');
    const action = String(ctx.args[0] || 'status').toLowerCase();
    const current = await runtime.groupSettings.get(ctx.chat, 'antiwebhook') || { enabled: false, action: 'delete' };
    if (action === 'status') return sendText(ctx, `Anti-webhook: ${current.enabled ? 'ON' : 'OFF'}\nAction: ${current.action || 'delete'}\nDetection: exposed Discord/Slack/Telegram webhook URLs and token-shaped secrets.`);
    if (!['on', 'off'].includes(action)) return sendText(ctx, `Usage: ${runtime.prefix}antiwebhook on|off [delete|warn|mute]`);
    const meta = await sock.groupMetadata(ctx.chat);
    const senderIds = [ctx.sender, ctx.senderAlt].filter(Boolean);
    const sender = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => senderIds.some(candidate => String(id || '').split('@')[0].split(':')[0] === String(candidate).split('@')[0].split(':')[0])));
    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
    const bot = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => botIds.some(candidate => String(id || '').split('@')[0].split(':')[0] === String(candidate).split('@')[0].split(':')[0])));
    if (!(sender?.admin || sender?.isAdmin || runtime.isOwner(ctx.sender))) return sendText(ctx, 'Only group administrators can change anti-webhook settings.');
    if (!(bot?.admin || bot?.isAdmin)) return sendText(ctx, 'The bot must be a group administrator before changing this setting.');
    const policyAction = ['delete', 'warn', 'mute'].includes(String(ctx.args[1] || '').toLowerCase()) ? String(ctx.args[1]).toLowerCase() : current.action || 'delete';
    await runtime.groupSettings.set(ctx.chat, 'antiwebhook', { enabled: action === 'on', action: policyAction });
    return sendText(ctx, `Anti-webhook ${action.toUpperCase()} (${policyAction}). This detects exposed webhook URLs/tokens; it cannot inspect or secure external webhook servers.`);
  }, { groupOnly: true, adminOnly: true });

  async function cobaltDownload(url, mode) {
    const endpoint = process.env.MEDIA_PROVIDER_URL;
    if (!endpoint) throw new Error('Media downloads are not configured. Set MEDIA_PROVIDER_URL to your own authorized Cobalt API instance.');
    const api = safePublicHttps(endpoint);
    if (!api) throw new Error('MEDIA_PROVIDER_URL must be a public HTTPS URL.');
    const headers = { accept: 'application/json', 'content-type': 'application/json' };
    if (process.env.MEDIA_PROVIDER_TOKEN) headers.authorization = `${process.env.MEDIA_PROVIDER_AUTH_SCHEME || 'Api-Key'} ${process.env.MEDIA_PROVIDER_TOKEN}`;
    const response = await fetch(api.toString().replace(/\/$/, ''), {
      method: 'POST', headers,
      body: JSON.stringify({ url, downloadMode: mode, audioFormat: 'mp3', audioBitrate: '128', videoQuality: '720', filenameStyle: 'pretty' }),
      signal: AbortSignal.timeout(45_000), redirect: 'error'
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.status === 'error') throw new Error(payload.error?.code || payload.text || `Media provider returned ${response.status}`);
    let target = payload.url;
    if (payload.status === 'picker' && Array.isArray(payload.picker)) target = payload.picker[0]?.url;
    if (!['tunnel', 'redirect', 'picker'].includes(payload.status) || !target) throw new Error('Media provider returned no downloadable item.');
    const downloadUrl = safePublicHttps(target);
    if (!downloadUrl) throw new Error('Media provider returned an unsafe download URL.');
    const allowedHosts = [api.hostname, ...(process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)];
    if (!isHostAllowed(downloadUrl.hostname, allowedHosts)) throw new Error('Download host is not on MEDIA_ALLOWED_DOWNLOAD_HOSTS.');
    const fileResponse = await fetch(downloadUrl, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
    if (!fileResponse.ok) throw new Error('Media download failed.');
    const mime = (fileResponse.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!/^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav|aac)|image\/(jpeg|png|webp|gif))$/.test(mime)) throw new Error('The provider returned an unsupported media type.');
    const declared = Number(fileResponse.headers.get('content-length') || 0);
    if (declared > MAX_DOWNLOAD) throw new Error('The media exceeds the 24 MB WhatsApp send limit.');
    const chunks = []; let size = 0;
    for await (const chunk of fileResponse.body) { const b = Buffer.from(chunk); size += b.length; if (size > MAX_DOWNLOAD) throw new Error('The media exceeds the 24 MB WhatsApp send limit.'); chunks.push(b); }
    const buffer = Buffer.concat(chunks, size);
    if (!buffer.length) throw new Error('The provider returned an empty file.');
    return { buffer, mime, filename: path.basename(payload.filename || 'thanxiee-media').replace(/[^\w.-]/g, '_').slice(0, 90) };
  }

  async function extendedDownload(url, platform, mode) {
    const endpoint = process.env.MEDIA_EXTENDED_PROVIDER_URL;
    if (!endpoint) throw new Error('MEDIA_EXTENDED_PROVIDER_URL is not configured.');
    const api = safePublicHttps(endpoint);
    if (!api) throw new Error('MEDIA_EXTENDED_PROVIDER_URL must be a public HTTPS URL.');
    const headers = { accept: 'application/json', 'content-type': 'application/json' };
    if (process.env.MEDIA_EXTENDED_PROVIDER_TOKEN) headers.authorization = `Bearer ${process.env.MEDIA_EXTENDED_PROVIDER_TOKEN}`;
    const payload = await fetchJson(api.toString(), { method: 'POST', headers, body: JSON.stringify({ platform, url, mode }) });
    if (payload.status !== 'success' || !payload.downloadUrl) throw new Error('Extended provider did not return a successful download.');
    const target = safePublicHttps(payload.downloadUrl);
    if (!target) throw new Error('Extended provider returned an unsafe URL.');
    const allowedHosts = [api.hostname, ...(process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)];
    if (!isHostAllowed(target.hostname, allowedHosts)) throw new Error('Download host is not on MEDIA_ALLOWED_DOWNLOAD_HOSTS.');
    const response = await fetch(target, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
    if (!response.ok) throw new Error('Extended media download failed.');
    const mime = (payload.mimeType || response.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!/^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav|aac)|image\/(jpeg|png|webp|gif))$/.test(mime)) throw new Error('Extended provider returned an unsupported media type.');
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_DOWNLOAD) throw new Error('The media exceeds the 24 MB WhatsApp send limit.');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) { const b = Buffer.from(chunk); size += b.length; if (size > MAX_DOWNLOAD) throw new Error('The media exceeds the 24 MB WhatsApp send limit.'); chunks.push(b); }
    return { buffer: Buffer.concat(chunks, size), mime, filename: path.basename(payload.filename || 'thanxiee-media').replace(/[^\w.-]/g, '_').slice(0, 90) };
  }

  async function platformCommand(ctx, platform, mode = 'auto') {
    if (!allowRate(ctx, 'media-download', 4)) return sendText(ctx, 'Media download limit reached. You can request up to four downloads per minute.');
    const raw = getUrlFromContext(ctx);
    if (!raw) return sendText(ctx, `Usage: ${runtime.prefix}${platform} https://...`);
    const parsed = safePublicHttps(raw);
    if (!parsed || !isHostAllowed(parsed.hostname, PLATFORM_HOSTS[platform] || [])) return sendText(ctx, `Provide a public HTTPS ${platform} link. Shortened or unrelated domains are not accepted.`);
    try {
      const media = COBALT_SUPPORTED.has(platform)
        ? await cobaltDownload(parsed.toString(), mode)
        : await extendedDownload(parsed.toString(), platform, mode);
      const caption = `WANNA-CRY THANXIEE · ${platform.toUpperCase()}\nSource: ${parsed.hostname}`;
      if (media.mime.startsWith('video/')) return sock.sendMessage(ctx.chat, { video: media.buffer, mimetype: media.mime, caption }, { quoted: ctx.msg });
      if (media.mime.startsWith('audio/')) return sock.sendMessage(ctx.chat, { audio: media.buffer, mimetype: media.mime, fileName: media.filename, ptt: false }, { quoted: ctx.msg });
      if (media.mime.startsWith('image/')) return sock.sendMessage(ctx.chat, { image: media.buffer, caption }, { quoted: ctx.msg });
      return sock.sendMessage(ctx.chat, { document: media.buffer, mimetype: media.mime, fileName: media.filename, caption }, { quoted: ctx.msg });
    } catch (error) {
      return sendText(ctx, error.message.includes('not configured') || error.message.includes('MEDIA_') ? error.message : `Could not retrieve this ${platform} item. Check provider support, permissions, and quota.`);
    }
  }

  for (const platform of ['tiktok', 'instagram', 'facebook', 'twitter', 'youtube', 'pinterest', 'reddit', 'threads', 'mediafire', 'gdrive']) {
    register(platform, `Retrieve public ${platform} media through a configured authorized provider`, async ctx => platformCommand(ctx, platform));
  }
  register('savetiktok', 'Save public TikTok media', async ctx => platformCommand(ctx, 'tiktok'));
  register('saveinsta', 'Save public Instagram media', async ctx => platformCommand(ctx, 'instagram'));
  register('savefb', 'Save public Facebook media', async ctx => platformCommand(ctx, 'facebook'));
  register('ytmp3', 'Download YouTube audio as MP3 through a configured provider', async ctx => platformCommand(ctx, 'youtube', 'audio'));
  register('ytmp4', 'Download YouTube video through a configured provider', async ctx => platformCommand(ctx, 'youtube', 'auto'));

  async function searchYoutube(query) {
    const key = process.env.YOUTUBE_API_KEY;
    if (key) {
      const data = await fetchJson(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=${encodeURIComponent(query)}&key=${encodeURIComponent(key)}`);
      const item = data.items?.[0];
      if (item?.id?.videoId) return `https://www.youtube.com/watch?v=${item.id.videoId}`;
    }
    const brave = process.env.BRAVE_SEARCH_API_KEY;
    if (brave) {
      const data = await fetchJson(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(`site:youtube.com/watch ${query}`)}&count=5`, { headers: { 'x-subscription-token': brave, accept: 'application/json' } });
      const item = (data.web?.results || []).find(result => { try { return isHostAllowed(new URL(result.url).hostname, PLATFORM_HOSTS.youtube); } catch { return false; } });
      if (item?.url) return item.url;
    }
    throw new Error('Song search requires YOUTUBE_API_KEY or BRAVE_SEARCH_API_KEY.');
  }
  for (const name of ['play', 'song']) register(name, 'Search YouTube and send the audio using the configured media provider', async ctx => {
    if (!allowRate(ctx, 'song-search', 4)) return sendText(ctx, 'Song search limit reached. Try again in one minute.');
    const query = ctx.args.join(' ').trim();
    if (!query || query.length > 160) return sendText(ctx, `Usage: ${runtime.prefix}${name} artist or song title`);
    try { const url = await searchYoutube(query); return platformCommand({ ...ctx, args: [url] }, 'youtube', 'audio'); }
    catch (error) { return sendText(ctx, error.message.includes('requires') ? error.message : 'Song search is temporarily unavailable.'); }
  });

  register('spotify', 'Show Spotify track or playlist metadata without downloading copyrighted audio', async ctx => {
    if (!allowRate(ctx, 'spotify-preview', 6)) return sendText(ctx, 'Spotify preview rate limit reached. Try again in one minute.');
    const raw = getUrlFromContext(ctx); const parsed = safePublicHttps(raw);
    if (!parsed || !isHostAllowed(parsed.hostname, PLATFORM_HOSTS.spotify)) return sendText(ctx, `Usage: ${runtime.prefix}spotify https://open.spotify.com/track/...`);
    try {
      const data = await fetchJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.toString())}`);
      return sendText(ctx, `SPOTIFY PREVIEW\n${data.title || 'Spotify item'}\nBy: ${data.author_name || 'Unknown'}\n${data.provider_name || 'Spotify'}\n${parsed.toString()}\nAudio is not downloaded.`);
    } catch { return sendText(ctx, 'Spotify preview is unavailable for this link.'); }
  });

  async function convertMedia(ctx, action) {
    if (!allowRate(ctx, 'media-convert', 3)) return sendText(ctx, 'Media conversion limit reached. Try again in one minute.');
    const media = await runtime.getMedia?.(ctx, ['image', 'sticker', 'video', 'document']);
    if (!media) return sendText(ctx, `Reply to a GIF, image, animated sticker or video, then use ${runtime.prefix}${action}.`);
    if (media.buffer.length > MAX_SCAN_FILE) return sendText(ctx, 'Input exceeds the 15 MB conversion limit.');
    let ffmpeg;
    try { ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static') || 'ffmpeg'; } catch { ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'; }
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'thanxiee-media-'));
    const input = path.join(temp, `input-${crypto.randomBytes(4).toString('hex')}`);
    const output = path.join(temp, action === 'tovideo' ? 'output.mp4' : action === 'togif' ? 'output.gif' : 'output.webp');
    try {
      await fs.writeFile(input, media.buffer, { mode: 0o600 });
      const stillImage = media.kind === 'image' && String(media.mime || '').toLowerCase() !== 'image/gif';
      const inputArgs = stillImage ? ['-loop', '1', '-framerate', '15'] : [];
      let args;
      if (action === 'tovideo') args = ['-y', '-v', 'error', ...inputArgs, '-i', input, '-t', '8', '-an', '-vf', 'fps=15,scale=720:-2:flags=lanczos', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output];
      else if (action === 'togif') args = ['-y', '-v', 'error', ...inputArgs, '-i', input, '-t', '8', '-vf', 'fps=12,scale=480:-1:flags=lanczos', '-loop', '0', output];
      else args = ['-y', '-v', 'error', ...inputArgs, '-i', input, '-t', '6', '-an', '-vf', 'fps=15,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000', '-c:v', 'libwebp', '-lossless', '0', '-q:v', '55', '-loop', '0', output];
      await execFileAsync(ffmpeg, args, { timeout: 45_000, maxBuffer: 2 * 1024 * 1024 });
      const result = await fs.readFile(output);
      const max = action === 'toanimation' || action === 'stickergif' ? 500 * 1024 : 10 * 1024 * 1024;
      if (!result.length || result.length > max) return sendText(ctx, `Converted output exceeds the ${Math.round(max / 1024)} KB limit.`);
      if (action === 'tovideo') return sock.sendMessage(ctx.chat, { video: result, mimetype: 'video/mp4', caption: 'Converted to MP4.' }, { quoted: ctx.msg });
      if (action === 'togif') return sock.sendMessage(ctx.chat, { document: result, mimetype: 'image/gif', fileName: 'thanxiee-converted.gif', caption: 'Converted to GIF.' }, { quoted: ctx.msg });
      return sock.sendMessage(ctx.chat, { sticker: result, isAnimated: true }, { quoted: ctx.msg });
    } catch (error) {
      runtime.logger?.warn?.({ err: error, action }, 'Media conversion failed');
      return sendText(ctx, 'Conversion failed. Confirm FFmpeg is installed and the source format is supported.');
    } finally { await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
  }
  register('stickergif', 'Convert a replied-to GIF/video into an animated WhatsApp sticker', async ctx => convertMedia(ctx, 'stickergif'));
  register('toanimation', 'Convert a replied-to image, GIF or video into an animated WhatsApp sticker', async ctx => convertMedia(ctx, 'toanimation'));
  register('tovideo', 'Convert a replied-to animated sticker or GIF to MP4', async ctx => convertMedia(ctx, 'tovideo'));
  register('togif', 'Convert a replied-to image, video or animated sticker to GIF', async ctx => convertMedia(ctx, 'togif'));

  return { safeBrowsing, virusTotalHash, webhookLeak };
}

module.exports = { installAdvancedMediaSecurity, safePublicHttps, isNonPublicIp, webhookLeak, isHostAllowed, PLATFORM_HOSTS, COBALT_SUPPORTED };
