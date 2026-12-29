'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { uniqueCommands, sections } = require('../src/commands/catalogue');
const root = path.join(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');

test('public catalogue contains 530 unique command names', () => {
  assert.equal(uniqueCommands.length, 530);
  assert.equal(new Set(uniqueCommands).size, 530);
});
test('catalogue sections contain no duplicate command names', () => {
  const all = Object.values(sections).flatMap(value => value.split(/\s+/).filter(Boolean));
  assert.equal(all.length, uniqueCommands.length);
  assert.equal(new Set(all).size, all.length);
});
test('multi-user sessions use separate auth namespaces and database leases', () => {
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'src/storage/supabase-auth.js'), 'utf8');
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  assert.match(manager, /claim\(sessionId, leaseOwnerId/);
  assert.match(manager, /renew\(sessionId, entry\.leaseOwnerId/);
  assert.match(manager, /sessionIdForNumber/);
  assert.match(auth, /scopedId/);
  assert.match(schema, /create table if not exists public\.bot_sessions/);
  assert.match(schema, /claim_wanna_cry_session_lease/);
  assert.match(schema, /bot_session_events/);
  assert.match(schema, /claim_token_hash/);
  assert.match(manager, /setSessionClaimToken/);
});
test('pairing is public while owner operations require authenticated owner identity', () => {
  assert.match(api, /post\('\/api\/pairing\/start', pairingRateLimit/);
  assert.match(api, /function requireAuth/);
  assert.match(api, /function requireOwner/);
  assert.match(api, /post\('\/api\/account\/sessions\/claim', requireAuth/);
  assert.match(api, /get\('\/api\/account\/sessions', requireAuth/);
  assert.match(api, /post\('\/api\/account\/sessions\/resume', requireAuth/);
  assert.match(api, /get\('\/api\/dashboard\/sessions', requireAuth, requireOwner/);
  assert.doesNotMatch(api, /DASHBOARD_TOKEN/);
});
test('dashboard is not served from the bot API', () => {
  assert.doesNotMatch(api, /sendFile\([^)]*dashboard/);
  assert.doesNotMatch(api, /app\.get\(['\"]\/dashboard/);
});
test('Chat Centre endpoints enforce authentication and membership checks', () => {
  assert.match(api, /get\('\/api\/chat\/conversations', requireAuth/);
  assert.match(api, /post\('\/api\/chat\/conversations\/:id\/messages', requireAuth/);
  assert.match(api, /post\('\/api\/chat\/conversations\/:id\/polls', requireAuth/);
  assert.match(api, /chat_members/);
  assert.match(api, /AI_API_KEY/);
});
test('command handlers are isolated per WhatsApp socket', () => {
  const source = fs.readFileSync(path.join(root, 'src/commands/index.js'), 'utf8');
  const installBody = source.slice(source.indexOf('function install(sock, runtime)'));
  assert.match(installBody, /const commands = new Map\(\)/);
  assert.doesNotMatch(source.slice(0, source.indexOf('function install(sock, runtime)')), /const commands = new Map\(\)/);
});
test('developer-only VIP administration remains separate from per-account owner controls', () => {
  const source = fs.readFileSync(path.join(root, 'src/commands/index.js'), 'utf8');
  assert.match(source, /developerOnly: Boolean\(options\.developerOnly\)/);
  assert.match(source, /command\.developerOnly && !runtime\.isDeveloper/);
  assert.match(source, /vip-create[\s\S]*developerOnly: true/);
});

test('session metadata updates cannot overwrite concurrent account claims', () => {
  const source = fs.readFileSync(path.join(root, 'src/storage/session-store.js'), 'utf8');
  assert.match(source, /\.update\(payload\)\.eq\('session_id', session\.session_id\)/);
  assert.doesNotMatch(source, /\.upsert\(\{\s*\.\.\.\(existing\s*\|\|\s*\{\}\)/);
});

test('abandoned pairing sessions expire and deleted sessions clear encrypted credentials', () => {
  const source = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  assert.match(source, /pairingExpiryTimer = setTimeout/);
  assert.match(source, /5 \* 60_000/);
  assert.match(source, /if \(remove\) await entry\.auth\.clear\(\)/);
});

test('public pairing is cleaned up if account claim preparation fails', () => {
  assert.match(api, /if \(!prepared\)\s*\{[\s\S]*stopSession\(result\.sessionId, true\)/);
});

test('restoring a saved session does not reset its original creation timestamp', () => {
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  assert.match(manager, /\.\.\.\(!saved \? \{ created_at: entry\.lastSeenAt \} : \{\}\)/);
});

test('Baileys dependency is on the patched v7 line and custom auth store supports current key types', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'src/storage/supabase-auth.js'), 'utf8');
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  assert.equal(pkg.dependencies['@whiskeysockets/baileys'], '7.3.0');
  assert.match(manager, /import\('@whiskeysockets\/baileys'\)/);
  assert.match(manager, /makeCacheableSignalKeyStore\(state\.keys/);
  assert.match(auth, /async \*listIds\(type\)/);
  assert.match(auth, /async \*list\(type\)/);
  assert.match(auth, /write_wanna_cry_auth_rows/);
  assert.match(schema, /create or replace function public\.write_wanna_cry_auth_rows/);
});

test('session settings are persisted independently for each paired account', () => {
  const store = fs.readFileSync(path.join(root, 'src/storage/session-store.js'), 'utf8');
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  assert.match(store, /async getSettings\(sessionId\)/);
  assert.match(store, /async setSetting\(sessionId, key, value\)/);
  assert.match(schema, /create table if not exists public\.bot_session_settings/);
});

test('private object storage scopes paths to paired sessions and rejects traversal', () => {
  const source = fs.readFileSync(path.join(root, 'src/storage/object-storage.js'), 'utf8');
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  assert.match(source, /const objectPath = \(sessionId, relativePath\) =>/);
  assert.match(source, /\.\.\.\/|segment === '\.\.'/);
  assert.match(source, /createSignedUrl/);
  assert.match(schema, /values \('thanxiee-assets', 'thanxiee-assets', false/);
});

test('concurrent session starts use unique per-attempt lease owners', () => {
  const source = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  assert.match(source, /const leaseOwnerId = `\$\{instanceId\}:\$\{crypto\.randomUUID\(\)\}`/);
  assert.match(source, /store\.claim\(sessionId, leaseOwnerId/);
  assert.match(source, /store\.renew\(sessionId, entry\.leaseOwnerId/);
});

test('abandoned pairing attempts are expired instead of restored without a pairing code', () => {
  const source = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  const store = fs.readFileSync(path.join(root, 'src/storage/session-store.js'), 'utf8');
  assert.match(source, /if \(row\.status === 'pairing'\)/);
  assert.match(source, /store\.expirePairing\(row\.session_id\)/);
  assert.match(store, /async expirePairing\(sessionId\)/);
});

test('reminder delivery uses a durable per-session table and atomic due-claim RPC', () => {
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  const store = fs.readFileSync(path.join(root, 'src/storage/reminder-store.js'), 'utf8');
  assert.match(schema, /create table if not exists public\.bot_reminders/);
  assert.match(schema, /claim_wanna_cry_due_reminders/);
  assert.match(schema, /status = 'sending' and updated_at < now\(\) - interval '2 minutes'/);
  assert.match(store, /db\.rpc\('claim_wanna_cry_due_reminders'/);
  assert.match(manager, /runtime\.reminders\.claimDue/);
});

test('free-host session capacity is configurable and reported in health summaries', () => {
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.match(manager, /const maxSessions = Math\.max\(1, Math\.min\(Number\(process\.env\.MAX_SESSIONS\) \|\| 2, 50\)\)/);
  assert.match(manager, /sessions\.size >= maxSessions/);
  assert.match(manager, /capacity: maxSessions/);
  assert.match(env, /MAX_SESSIONS=2/);
});

test('sessions exceeding configured host capacity are marked paused during restore', () => {
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  assert.match(manager, /reached its/);
  assert.match(manager, /status: 'paused'/);
  assert.match(manager, /Saved session paused because this host is at capacity/);
});

test('contacts are stored in a session-scoped Supabase table', () => {
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  const store = fs.readFileSync(path.join(root, 'src/storage/contact-store.js'), 'utf8');
  const manager = fs.readFileSync(path.join(root, 'src/session-manager.js'), 'utf8');
  assert.match(schema, /create table if not exists public\.bot_contacts/);
  assert.match(schema, /primary key \(session_id, jid\)/);
  assert.match(store, /eq\('session_id', sessionId\)/);
  assert.match(manager, /contacts: createContactStore\(sessionId\)/);
});

test('dashboard AI assistant uses the Responses API with per-user rate limits', () => {
  const source = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
  assert.match(source, /requestAIResponse/);
  assert.match(source, /assistantRateLimits/);
  assert.match(source, /rate\.count >= 10/);
  assert.match(source, /result\.text/);
});

test('dashboard chat profiles are backfilled for existing Supabase Auth users', () => {
  const schema = fs.readFileSync(path.join(root, 'supabase-schema.sql'), 'utf8');
  assert.match(schema, /insert into public\.chat_profiles\(user_id, display_name, username\)[\s\S]*?from auth\.users u/);
});

test('image media dependencies and processor are included in the bot package', () => {
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const source=fs.readFileSync(path.join(root,'src/commands/media-tools.js'),'utf8');
  assert.ok(pkg.dependencies.sharp);
  assert.ok(pkg.dependencies.jsqr);
  assert.ok(pkg.dependencies['ffmpeg-static']);
  assert.match(source,/register\('compress'/);
  assert.match(source,/register\('groupavatar'/);
  assert.match(source,/register\('readqr'/);
});

test('sticker collections and items are isolated by WhatsApp session', () => {
  const schema=fs.readFileSync(path.join(root,'supabase-schema.sql'),'utf8');
  const store=fs.readFileSync(path.join(root,'src/storage/sticker-pack-store.js'),'utf8');
  assert.match(schema,/create table if not exists public\.bot_sticker_packs/);
  assert.match(schema,/create table if not exists public\.bot_sticker_items/);
  assert.match(schema,/foreign key \(session_id, pack_id\) references public\.bot_sticker_packs/);
  assert.match(store,/eq\('session_id',sessionId\)/);
});

test('environment templates and Render Blueprint pin the required THANXIEE pairing code', () => {
  const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const blueprint = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  const pairing = fs.readFileSync(path.join(root, 'src/pairing-code.js'), 'utf8');
  assert.match(env, /^PAIRING_CODE=THANXIEE$/m);
  assert.match(blueprint, /key: PAIRING_CODE\s+value: THANXIEE/);
  assert.match(pairing, /DEFAULT_PAIRING_CODE = 'THANXIEE'/);
  assert.match(pairing, /requestPairingCode\(phoneNumber, requestedCode\)/);
});

test('OpenRouter free AI defaults are documented and vision is opt-in', () => {
  const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const ai = fs.readFileSync(path.join(root, 'src/ai-provider.js'), 'utf8');
  assert.match(env, /^AI_PROVIDER=openrouter$/m);
  assert.match(env, /^AI_MODEL=openrouter\/free$/m);
  assert.match(env, /^AI_VISION_MODEL=$/m);
  assert.match(ai, /https:\/\/openrouter\.ai\/api\/v1/);
});
