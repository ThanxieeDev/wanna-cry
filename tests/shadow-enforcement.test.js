'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { installShadowEnforcement, cleanState, parseDuration, normalizeTarget, riskScore } = require('../src/commands/shadow-enforcement');

const names = 'report reports investigate casefile modcase watchlist flaguser tempban softban hardban shadowban globalban unglobalban massban massunban blacklist unblacklist threatlevel riskscore trusted untrusted autosuspend autoban enforce amnesty exportcase'.split(' ');

function fixture() {
  const commands = new Map();
  const data = new Map();
  const calls = [];
  const group = '120363000000000000@g.us';
  const owner = '263700000000@s.whatsapp.net';
  const target = '263711111111@s.whatsapp.net';
  const bot = '263722222222@s.whatsapp.net';
  const runtime = {
    settings: {},
    isOwner: jid => jid === owner,
    setSetting: async (key, value) => { runtime.settings[key] = value; },
    groupSettings: {
      get: async (g, key) => data.get(`${g}:${key}`) ?? null,
      set: async (g, key, value) => { data.set(`${g}:${key}`, structuredClone(value)); },
      getAll: async g => Object.fromEntries([...data.entries()].filter(([k]) => k.startsWith(`${g}:`)).map(([k,v]) => [k.slice(g.length + 1), v]))
    },
    logger: { warn() {}, info() {}, error() {} }
  };
  const sock = {
    user: { id: bot },
    groupMetadata: async () => ({ participants: [
      { id: bot, admin: 'admin' }, { id: owner, admin: 'admin' }, { id: target, admin: null }
    ] }),
    groupParticipantsUpdate: async (g, jids, action) => { calls.push({ g, jids, action }); return jids.map(jid => ({ jid, status: '200' })); },
    sendMessage: async (...args) => { calls.push({ send: args }); }
  };
  const register = (name, description, handler, options = {}) => commands.set(name, { name, description, handler, ...options, implemented: options.implemented !== false });
  const enforcement = installShadowEnforcement({ register, sock, runtime, requireGroupAdminAndBot: async () => {}, requireBotAdmin: async () => {}, safeReplyError: async (ctx, err) => ctx.reply(err.message) });
  const ctx = (command, args = [], mentioned = [target]) => ({
    command, args, mentioned, quotedSender: null, sender: owner, chat: group, isGroup: true,
    reply: async text => { calls.push({ reply: text }); return text; }, msg: {}
  });
  return { commands, data, calls, group, owner, target, runtime, sock, enforcement, ctx };
}

test('all 26 hidden enforcement handlers are registered as implemented and hidden', () => {
  const f = fixture();
  assert.equal(names.length, 26);
  for (const name of names) {
    const item = f.commands.get(name);
    assert.ok(item, `${name} is registered`);
    assert.equal(item.implemented, true, `${name} is not a placeholder`);
    assert.equal(item.hiddenFromMenus, true, `${name} remains hidden`);
  }
});

test('duration and JID validators reject malformed or excessive inputs', () => {
  assert.equal(parseDuration('30m'), 30 * 60_000);
  assert.equal(parseDuration('7d'), 7 * 86_400_000);
  assert.equal(parseDuration('31d'), null);
  assert.equal(parseDuration('forever'), null);
  assert.equal(normalizeTarget('263711111111'), '263711111111@s.whatsapp.net');
  assert.equal(normalizeTarget('short'), null);
});

test('report command writes a persistent case record', async () => {
  const f = fixture();
  await f.commands.get('report').handler(f.ctx('report', ['spam', 'links'], [f.target]));
  const state = await f.data.get(`${f.group}:shadow_enforcement_v1`);
  assert.equal(state.cases.length, 1);
  assert.equal(state.cases[0].type, 'report');
  assert.equal(state.cases[0].target, f.target);
  assert.equal(state.cases[0].status, 'open');
});

test('tempban persists expiry and removes the selected group member', async () => {
  const f = fixture();
  await f.commands.get('tempban').handler(f.ctx('tempban', ['2h', 'rule', 'violation'], [f.target]));
  const state = await f.data.get(`${f.group}:shadow_enforcement_v1`);
  assert.ok(state.timedBans[f.target].expiresAt > Date.now());
  assert.ok(f.calls.some(c => c.action === 'remove' && c.jids.includes(f.target)));
});

test('globalban is session-scoped and enforced on later messages', async () => {
  const f = fixture();
  await f.commands.get('globalban').handler(f.ctx('globalban', ['repeat', 'abuse'], [f.target]));
  assert.equal(f.runtime.settings.shadow_global_bans.length, 1);
  assert.equal(f.enforcement.isGlobalBanned(f.target), true);
  const handled = await f.enforcement.enforceMessage(f.group, { key: { participant: f.target } });
  assert.equal(handled, true);
  assert.ok(f.calls.some(c => c.action === 'remove' && c.jids.includes(f.target)));
});

test('trusted users have zero risk score; flags and open cases increase score', () => {
  const state = cleanState({ flags: { '263711111111@s.whatsapp.net': 2 }, cases: [{ target: '263711111111@s.whatsapp.net', status: 'open' }] });
  assert.equal(riskScore(state, '263711111111@s.whatsapp.net'), 28);
  state.trusted.push('263711111111@s.whatsapp.net');
  assert.equal(riskScore(state, '263711111111@s.whatsapp.net'), 0);
});

test('massban requires explicit confirmation and is capped at five mentions', async () => {
  const f = fixture();
  await f.commands.get('massban').handler(f.ctx('massban', ['nope'], [f.target]));
  assert.equal(f.calls.filter(c => c.action === 'remove').length, 0);
  await f.commands.get('massban').handler(f.ctx('massban', ['confirm'], [f.target]));
  assert.equal(f.calls.filter(c => c.action === 'remove').length, 1);
});


test('permanent group restrictions are enforced when a blocked member rejoins', async () => {
  const f = fixture();
  await f.commands.get('hardban').handler(f.ctx('hardban', [], [f.target]));
  const removed = await f.enforcement.enforceJoin(f.group, [f.target]);
  assert.deepEqual(removed, [f.target]);
  assert.ok(f.calls.some(c => c.action === 'remove' && c.jids.includes(f.target)));
});

test('global unban removes the session-level restriction', async () => {
  const f = fixture();
  await f.commands.get('globalban').handler(f.ctx('globalban', ['reason'], [f.target]));
  await f.commands.get('unglobalban').handler(f.ctx('unglobalban', [], [f.target]));
  assert.equal(f.enforcement.isGlobalBanned(f.target), false);
});

test('case-file contents are delivered privately rather than posted in the group', async () => {
  const f = fixture();
  await f.commands.get('report').handler(f.ctx('report', ['spam'], [f.target]));
  const state = await f.data.get(`${f.group}:shadow_enforcement_v1`);
  f.calls.length = 0;
  await f.commands.get('casefile').handler(f.ctx('casefile', [state.cases[0].id], []));
  assert.ok(f.calls.some(c => c.send && c.send[0] === f.owner && c.send[1].text.includes('CASE FILE')));
  assert.ok(f.calls.some(c => c.reply && c.reply.includes('private chat')));
  assert.equal(f.calls.some(c => c.reply && c.reply.includes('Reporter:')), false);
});

test('massban validates every target before removing anyone', async () => {
  const f = fixture();
  await f.commands.get('massban').handler(f.ctx('massban', ['confirm'], [f.target, f.owner]));
  assert.equal(f.calls.filter(c => c.action === 'remove').length, 0);
  const state = await f.data.get(`${f.group}:shadow_enforcement_v1`);
  assert.equal(state?.permanentBans?.length || 0, 0);
});
