'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { installAdvancedMediaSecurity, safePublicHttps, isNonPublicIp, webhookLeak, isHostAllowed, COBALT_SUPPORTED } = require('../src/commands/advanced-media-security');

function createHarness() {
  const registered = new Map();
  const settings = new Map();
  const replies = [];
  const sent = [];
  const runtime = {
    prefix: '.',
    groupSettings: {
      async get(group, key) { return settings.get(`${group}:${key}`) || null; },
      async set(group, key, value) { settings.set(`${group}:${key}`, value); }
    },
    logger: { warn() {} },
    isOwner: jid => String(jid || '').startsWith('263700000000')
  };
  const sock = {
    user: { id: '263700000000:1@s.whatsapp.net' },
    async groupMetadata() { return { participants: [{ id: '263700000000@s.whatsapp.net', admin: 'admin' }] }; },
    async sendMessage(...args) { sent.push(args); }
  };
  const register = (name, description, handler, options = {}) => registered.set(name, { name, description, handler, ...options });
  installAdvancedMediaSecurity({ sock, runtime, register, commands: registered });
  const ctx = (overrides = {}) => ({ chat: '12345@g.us', sender: '263700000000@s.whatsapp.net', senderAlt: null, args: [], isGroup: true, quotedMessage: null, reply: async text => replies.push(text), ...overrides });
  return { registered, settings, replies, sent, runtime, sock, ctx };
}

test('public security and media command handlers are all concrete', () => {
  const { registered } = createHarness();
  const names = ['antivirus','antimalware','antiphishing','antiviruscheck','play','song','tiktok','instagram','facebook','twitter','youtube','mediafire','gdrive','ytmp3','ytmp4','spotify','pinterest','threads','reddit','savetiktok','saveinsta','savefb','stickergif','tovideo','toanimation','togif','antiwebhook'];
  for (const name of names) assert.equal(typeof registered.get(name)?.handler, 'function', `${name} should be registered`);
});

test('public HTTPS validator rejects private and credential-bearing URLs', () => {
  assert.equal(safePublicHttps('http://example.com'), null);
  assert.equal(safePublicHttps('https://user:pass@example.com'), null);
  assert.equal(safePublicHttps('https://127.0.0.1/a'), null);
  assert.equal(safePublicHttps('https://192.168.1.2/a'), null);
  assert.equal(safePublicHttps('https://[::1]/a'), null);
  assert.equal(safePublicHttps('https://[fd00::1]/a'), null);
  assert.equal(isNonPublicIp('172.31.1.1'), true);
  assert.equal(isNonPublicIp('100.64.0.1'), true);
  assert.equal(safePublicHttps('https://example.com/a').hostname, 'example.com');
});

test('webhook secret detector catches Discord, Slack and token-shaped leaks', () => {
  assert.equal(webhookLeak('https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456'), true);
  assert.equal(webhookLeak('https://hooks.slack.com/services/T00000000/B00000000/abcdefghijklmnopqrstuvwx'), true);
  assert.equal(webhookLeak('webhook_token=abcdefghijklmnopqrstuvwxyz123456'), true);
  assert.equal(webhookLeak('hello group https://example.com'), false);
});

test('platform host allowlist is exact or subdomain-bound', () => {
  assert.equal(isHostAllowed('www.youtube.com', ['youtube.com']), true);
  assert.equal(isHostAllowed('youtube.com.attacker.test', ['youtube.com']), false);
  assert.equal(COBALT_SUPPORTED.has('youtube'), true);
  assert.equal(COBALT_SUPPORTED.has('threads'), false);
});

test('antiwebhook configuration is restricted to group admins and persists', async () => {
  const { registered, settings, replies, ctx } = createHarness();
  await registered.get('antiwebhook').handler(ctx({ args: ['on', 'mute'] }));
  assert.deepEqual(settings.get('12345@g.us:antiwebhook'), { enabled: true, action: 'mute' });
  assert.match(replies.at(-1), /Anti-webhook ON/);
});

test('URL scan uses Google Safe Browsing and reports a detected threat', async () => {
  const oldKey = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  const oldFetch = global.fetch;
  process.env.GOOGLE_SAFE_BROWSING_API_KEY = 'test-key';
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ matches: [{ threatType: 'SOCIAL_ENGINEERING' }] }) };
  };
  try {
    const { registered, replies, ctx } = createHarness();
    await registered.get('antiphishing').handler(ctx({ args: ['https://example.com/login'] }));
    assert.match(request.url, /safebrowsing.googleapis.com/);
    assert.equal(request.body.threatInfo.entries[0].url, 'https://example.com/login');
    assert.match(replies.at(-1), /THREAT DETECTED/);
  } finally {
    global.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GOOGLE_SAFE_BROWSING_API_KEY; else process.env.GOOGLE_SAFE_BROWSING_API_KEY = oldKey;
  }
});

test('media commands fail honestly when no authorized provider is configured', async () => {
  const old = process.env.MEDIA_PROVIDER_URL;
  delete process.env.MEDIA_PROVIDER_URL;
  try {
    const { registered, replies, ctx } = createHarness();
    await registered.get('youtube').handler(ctx({ args: ['https://www.youtube.com/watch?v=abc123'] }));
    assert.match(replies.at(-1), /MEDIA_PROVIDER_URL/);
  } finally { if (old === undefined) delete process.env.MEDIA_PROVIDER_URL; else process.env.MEDIA_PROVIDER_URL = old; }
});

test('Cobalt-compatible media provider is authenticated, host-allowlisted and sends bounded video', async () => {
  const saved = {
    url: process.env.MEDIA_PROVIDER_URL,
    token: process.env.MEDIA_PROVIDER_TOKEN,
    scheme: process.env.MEDIA_PROVIDER_AUTH_SCHEME,
    hosts: process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS
  };
  const oldFetch = global.fetch;
  process.env.MEDIA_PROVIDER_URL = 'https://cobalt.example/';
  process.env.MEDIA_PROVIDER_TOKEN = 'provider-secret';
  process.env.MEDIA_PROVIDER_AUTH_SCHEME = 'Api-Key';
  process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS = 'cdn.example';
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === 'https://cobalt.example') return new Response(JSON.stringify({ status: 'tunnel', url: 'https://cdn.example/video.mp4', filename: 'clip.mp4' }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(Buffer.from('small-video'), { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '11' } });
  };
  try {
    const { registered, sent, ctx } = createHarness();
    await registered.get('youtube').handler(ctx({ args: ['https://www.youtube.com/watch?v=abc123'] }));
    assert.match(calls[0].options.headers.authorization, /^Api-Key provider-secret$/);
    assert.equal(JSON.parse(calls[0].options.body).downloadMode, 'auto');
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1].mimetype, 'video/mp4');
    assert.equal(sent[0][1].caption.includes('YOUTUBE'), true);
  } finally {
    global.fetch = oldFetch;
    for (const [key, value] of Object.entries({ MEDIA_PROVIDER_URL: saved.url, MEDIA_PROVIDER_TOKEN: saved.token, MEDIA_PROVIDER_AUTH_SCHEME: saved.scheme, MEDIA_ALLOWED_DOWNLOAD_HOSTS: saved.hosts })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('extended media provider contract rejects unapproved download hosts', async () => {
  const saved = { url: process.env.MEDIA_EXTENDED_PROVIDER_URL, hosts: process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS };
  const oldFetch = global.fetch;
  process.env.MEDIA_EXTENDED_PROVIDER_URL = 'https://extended.example/download';
  process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS = 'cdn.example';
  global.fetch = async () => new Response(JSON.stringify({ status: 'success', downloadUrl: 'https://evil.example/file.mp4', mimeType: 'video/mp4' }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const { registered, replies, ctx } = createHarness();
    await registered.get('threads').handler(ctx({ args: ['https://www.threads.net/@user/post/123'] }));
    assert.match(replies.at(-1), /MEDIA_ALLOWED_DOWNLOAD_HOSTS/);
  } finally {
    global.fetch = oldFetch;
    if (saved.url === undefined) delete process.env.MEDIA_EXTENDED_PROVIDER_URL; else process.env.MEDIA_EXTENDED_PROVIDER_URL = saved.url;
    if (saved.hosts === undefined) delete process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS; else process.env.MEDIA_ALLOWED_DOWNLOAD_HOSTS = saved.hosts;
  }
});


test('VirusTotal 404 is reported as an unknown hash without uploading private media', async () => {
  const oldKey = process.env.VIRUSTOTAL_API_KEY;
  const oldFetch = global.fetch;
  process.env.VIRUSTOTAL_API_KEY = 'test-key';
  let requestedUrl = '';
  global.fetch = async url => { requestedUrl = String(url); return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404, headers: { 'content-type': 'application/json' } }); };
  try {
    // Exercise the hash-only lookup with a tiny buffer; no upload endpoint is called.
    const harness = createHarness();
    const installed = installAdvancedMediaSecurity({ sock: harness.sock, runtime: harness.runtime, register: (name, description, handler) => {}, commands: new Map() });
    const result = await installed.virusTotalHash(Buffer.from('private-test-file'));
    assert.equal(result.found, false);
    assert.match(requestedUrl, /api\/v3\/files\//);
    assert.doesNotMatch(requestedUrl, /upload/);
  } finally {
    global.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.VIRUSTOTAL_API_KEY; else process.env.VIRUSTOTAL_API_KEY = oldKey;
  }
});


test('image-to-GIF conversion uses the configured FFmpeg executable and sends a GIF document', async () => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'thanxiee-ffmpeg-test-'));
  const executable = path.join(temp, 'fake-ffmpeg');
  const argsFile = path.join(temp, 'args.json');
  const oldPath = process.env.FFMPEG_PATH;
  const oldArgs = process.env.FFMPEG_TEST_ARGS_FILE;
  await fs.writeFile(executable, '#!/usr/bin/env node\nconst fs=require("node:fs"); const args=process.argv.slice(2); fs.writeFileSync(process.env.FFMPEG_TEST_ARGS_FILE, JSON.stringify(args)); fs.writeFileSync(args.at(-1), Buffer.from("GIF89a"));\n');
  await fs.chmod(executable, 0o700);
  process.env.FFMPEG_PATH = executable;
  process.env.FFMPEG_TEST_ARGS_FILE = argsFile;
  try {
    const harness = createHarness();
    harness.runtime.getMedia = async () => ({ buffer: Buffer.from('image-input'), kind: 'image' });
    await harness.registered.get('togif').handler(harness.ctx({ quotedMessage: { imageMessage: {} } }));
    const args = JSON.parse(await fs.readFile(argsFile, 'utf8'));
    assert.ok(args.includes('-loop'));
    assert.ok(args.includes('1'));
    assert.equal(harness.sent.length, 1);
    assert.equal(harness.sent[0][1].mimetype, 'image/gif');
    assert.equal(harness.sent[0][1].fileName, 'thanxiee-converted.gif');
  } finally {
    if (oldPath === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = oldPath;
    if (oldArgs === undefined) delete process.env.FFMPEG_TEST_ARGS_FILE; else process.env.FFMPEG_TEST_ARGS_FILE = oldArgs;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
