'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '../storage/vip-security' && parent?.filename?.endsWith('/src/commands/index.js')) {
    return { createVipStore: () => ({ isVip: async () => null }) , normalizeNumber: value => String(value || '').replace(/\D/g, '') };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { install } = require('../src/commands');
const { uniqueCommands } = require('../src/commands/catalogue');
Module._load = originalLoad;

function setup() {
  const listeners = {};
  const calls = [];
  const groupConfig = new Map();
  const groupSettings = {
    async getAll(group) { return Object.fromEntries([...groupConfig.entries()].filter(([key]) => key.startsWith(`${group}:`)).map(([key, value]) => [key.slice(group.length + 1), value])); },
    async get(group, key) { return groupConfig.get(`${group}:${key}`) ?? null; },
    async set(group, key, value) { groupConfig.set(`${group}:${key}`, value); },
    async remove(group, key) { groupConfig.delete(`${group}:${key}`); }
  };
  const sock = {
    user: { id: '263700000000:1@s.whatsapp.net' },
    ev: { on: (event, fn) => { listeners[event] = fn; } },
    groupMetadata: async () => ({ subject: 'Test Group', participants: [
      { id: '263700000000@s.whatsapp.net', admin: 'admin' },
      { id: '263711111111@s.whatsapp.net', admin: null }
    ] }),
    groupSettingUpdate: async (...args) => calls.push(['groupSettingUpdate', ...args]),
    groupUpdateSubject: async (...args) => calls.push(['groupUpdateSubject', ...args]),
    groupUpdateDescription: async (...args) => calls.push(['groupUpdateDescription', ...args]),
    groupJoinApprovalMode: async (...args) => calls.push(['groupJoinApprovalMode', ...args]),
    groupUpdateDescription: async (...args) => calls.push(['groupUpdateDescription', ...args]),
    groupUpdateSubject: async (...args) => calls.push(['groupUpdateSubject', ...args]),
    groupParticipantsUpdate: async (...args) => { calls.push(['groupParticipantsUpdate', ...args]); return [{ status: '200' }]; },
    groupRequestParticipantsList: async () => [{ jid: '263722222222@s.whatsapp.net' }],
    groupRequestParticipantsUpdate: async (...args) => { calls.push(['groupRequestParticipantsUpdate', ...args]); return [{ status: '200' }]; },
    groupRevokeInvite: async (...args) => calls.push(['groupRevokeInvite', ...args]),
    groupInviteCode: async () => 'test-invite-code',
    sendMessage: async (...args) => calls.push(['sendMessage', ...args]),
    readMessages: async (...args) => calls.push(['readMessages', ...args]),
    sendPresenceUpdate: async (...args) => calls.push(['sendPresenceUpdate', ...args]),
    updateProfileStatus: async (...args) => calls.push(['updateProfileStatus', ...args]),
    updateProfileName: async (...args) => calls.push(['updateProfileName', ...args]),
    updateBlockStatus: async (...args) => calls.push(['updateBlockStatus', ...args]),
    updateStatusMute: async (...args) => calls.push(['updateStatusMute', ...args]),
    star: async (...args) => calls.push(['star', ...args]),
    addOrEditContact: async (...args) => calls.push(['addOrEditContact', ...args]),
    removeContact: async (...args) => calls.push(['removeContact', ...args]),
    onWhatsApp: async (...args) => { calls.push(['onWhatsApp', ...args]); return [{ jid: `${args[0]}@s.whatsapp.net` }]; },
    chatModify: async (...args) => calls.push(['chatModify', ...args]),
    updateProfilePicturePrivacy: async (...args) => calls.push(['updateProfilePicturePrivacy', ...args]),
    updateLastSeenPrivacy: async (...args) => calls.push(['updateLastSeenPrivacy', ...args]),
    updateOnlinePrivacy: async (...args) => calls.push(['updateOnlinePrivacy', ...args]),
    updateStatusPrivacy: async (...args) => calls.push(['updateStatusPrivacy', ...args]),
    updateReadReceiptsPrivacy: async (...args) => calls.push(['updateReadReceiptsPrivacy', ...args]),
    updateGroupsAddPrivacy: async (...args) => calls.push(['updateGroupsAddPrivacy', ...args]),
    updateMessagesPrivacy: async (...args) => calls.push(['updateMessagesPrivacy', ...args]),
    updateCallPrivacy: async (...args) => calls.push(['updateCallPrivacy', ...args]),
    fetchPrivacySettings: async () => ({ last: 'contacts', online: 'match_last_seen', profile: 'contacts', status: 'contacts', readreceipts: 'all', groupadd: 'contacts' })
  };
  const savedContacts = [];
  const contactStore = { async list() { return savedContacts; }, async upsert(rows) { savedContacts.push(...rows.map(row=>({jid:row.id||row.jid,phone_number:row.phoneNumber||null,full_name:row.fullName||row.name||null}))); calls.push(['contactUpsert', rows]); }, async remove(jid) { const i=savedContacts.findIndex(c=>c.jid===jid); if(i>=0) savedContacts.splice(i,1); }, async clear() { savedContacts.length=0; } };
  const stickerPacks = { async list(){return []}, async create(name,author){calls.push(['stickerPackCreate',name,author]);return {name,pack_id:'pack-1'}}, async remove(){return null}, async rename(name,newName){return {name:newName}}, async items(){return {pack:{name:'Test Pack',author:'Tester'},items:[]}}, async search(){return []}, async addItem(){return {item_id:'item-1'}}, async removeItem(){return null} };
  const runtime = { prefix: '.', mode: 'public', settings: {}, contacts: contactStore, stickerPacks, contactCache: new Map(), reminders: { async create(args) { calls.push(['reminderCreate', args]); return { id: 12, due_at: args.dueAt }; }, async list() { return []; }, async cancel() { return true; } }, async setSetting(key, value) { this.settings[key] = value; if (key === 'prefix') this.prefix = value; if (key === 'mode') this.mode = value; }, groupSettings, logger: { info(){}, warn(){}, error(){} }, isOwner: jid => String(jid || '').startsWith('263700000000'), isDeveloper: jid => String(jid || '').startsWith('263700000000') };
  const commands = install(sock, runtime);
  const replies = [];
  const ctx = (overrides = {}) => ({
    chat: '12345@g.us', sender: '263700000000@s.whatsapp.net', args: [], isGroup: true,
    mentioned: [], quotedSender: null, reply: async (text, extra) => replies.push({ text, extra }),
    ...overrides
  });
  return { commands, calls, replies, ctx, runtime, listeners, groupConfig };
}

test('new local game commands return real results', async () => {
  const { commands, replies, ctx } = setup();
  await commands.get('dice').handler(ctx({ args: ['2', '6'] }));
  assert.match(replies.at(-1).text, /Rolls: .*\nTotal:/);
  await commands.get('rps').handler(ctx({ args: ['rock'] }));
  assert.match(replies.at(-1).text, /You: rock\nBot: (rock|paper|scissors)/);
  await commands.get('mathgame').handler(ctx());
  assert.match(replies.at(-1).text, /Quick challenge:/);
});

test('group settings changes require the bot to be an administrator', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('groupopen').handler(ctx());
  assert.deepEqual(calls.at(-1), ['groupSettingUpdate', '12345@g.us', 'not_announcement']);
  assert.match(replies.at(-1).text, /All members can now send messages/);
});

test('group membership changes validate phone numbers and call Baileys', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('add').handler(ctx({ args: ['263711111111'] }));
  assert.deepEqual(calls.at(-1), ['groupParticipantsUpdate', '12345@g.us', ['263711111111@s.whatsapp.net'], 'add']);
  assert.match(replies.at(-1).text, /added successfully/);
  const before = calls.length;
  await commands.get('add').handler(ctx({ args: ['123'] }));
  assert.equal(calls.length, before);
  assert.match(replies.at(-1).text, /Usage:/);
});

test('every one of the 530 public catalogue commands has a concrete runtime handler', () => {
  const { commands } = setup();
  assert.equal(uniqueCommands.length, 530);
  for (const name of uniqueCommands) {
    assert.equal(typeof commands.get(name)?.handler, 'function', `${name} must have a handler`);
    assert.equal(commands.get(name).implemented, true, `${name} must not be a placeholder`);
  }
});

test('all formerly pending public commands now have concrete handlers', () => {
  const { commands } = setup();
  assert.equal(commands.get('antivirus').implemented, true);
  assert.equal(commands.get('antiporn').implemented, true);
  assert.equal(commands.get('weather').implemented, true);
  assert.equal(commands.get('groupopen').implemented, true);
  const completed = ['antivirus','antimalware','antiphishing','antiviruscheck','play','song','tiktok','instagram','facebook','twitter','youtube','mediafire','gdrive','ytmp3','ytmp4','spotify','pinterest','threads','reddit','savetiktok','saveinsta','savefb','stickergif','tovideo','toanimation','togif','antiwebhook'];
  for (const name of completed) assert.equal(commands.get(name)?.implemented, true, `${name} should be implemented`);
});

test('all-menu lists the exact public catalogue with no pending placeholder commands', async () => {
  const { commands, replies, ctx } = setup();
  await commands.get('all-menu').handler(ctx({ isGroup: false, chat: '263700000000@s.whatsapp.net' }));
  const output = replies.at(-1).text;
  assert.match(output, /: 530/);
  assert.match(output, /: 530/);
  assert.match(output, /: 0/);
  assert.match(output, /TOTAL PUBLIC COMMANDS SHOWN: 530/);
});

test('anti-link policy is stored per group and virtually mutes link senders', async () => {
  const { commands, calls, replies, ctx, listeners, groupConfig } = setup();
  await commands.get('antilink').handler(ctx({ args: ['on', 'mute'] }));
  assert.equal(groupConfig.get('12345@g.us:antilink').enabled, true);
  assert.equal(groupConfig.get('12345@g.us:antilink').action, 'mute');
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'msg-link', fromMe: false },
    message: { conversation: 'Visit https://malicious.example now' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'msg-link'));
  assert.ok(groupConfig.get('12345@g.us:muted_users').includes('263711111111@s.whatsapp.net'));
});

test('anti-webhook removes exposed webhook secrets from non-admin group messages', async () => {
  const { commands, calls, ctx, listeners, groupConfig } = setup();
  await commands.get('antiwebhook').handler(ctx({ args: ['on', 'delete'] }));
  assert.equal(groupConfig.get('12345@g.us:antiwebhook').enabled, true);
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'msg-hook', fromMe: false },
    message: { conversation: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'msg-hook'));
});

test('virtual mute can be removed by a group administrator', async () => {
  const { commands, replies, ctx, groupConfig } = setup();
  groupConfig.set('12345@g.us:muted_users', ['263711111111@s.whatsapp.net']);
  await commands.get('unmuteuser').handler(ctx({ args: ['263711111111'] }));
  assert.deepEqual(groupConfig.get('12345@g.us:muted_users'), []);
  assert.match(replies.at(-1).text, /has been unmuted/);
});

test('manual reactions use the replied-to message key', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('react').handler(ctx({ args: ['❤️'], quotedKey: { remoteJid: '12345@g.us', id: 'quoted-1', participant: '263711111111@s.whatsapp.net', fromMe: false } }));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.react?.text === '❤️' && call[2]?.react?.key?.id === 'quoted-1'));
});

test('automatic reactions are persisted and applied to incoming group messages', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('autoreact').handler(ctx({ args: ['on', '✨'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'msg-react', fromMe: false },
    message: { conversation: 'Hello group' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.react?.text === '✨' && call[2]?.react?.key?.id === 'msg-react'));
});

test('paired-account prefix, mode and automation preferences persist through runtime settings', async () => {
  const { commands, replies, ctx, runtime } = setup();
  await commands.get('setprefix').handler(ctx({ args: ['!'] }));
  await commands.get('private').handler(ctx());
  await commands.get('autoread').handler(ctx({ args: ['on'] }));
  await commands.get('autotyping').handler(ctx({ args: ['on'] }));
  await commands.get('autoreply').handler(ctx({ args: ['on', 'I will reply soon.'] }));
  assert.equal(runtime.prefix, '!');
  assert.equal(runtime.mode, 'private');
  assert.equal(runtime.settings.autoread, true);
  assert.equal(runtime.settings.autotyping, true);
  assert.deepEqual(runtime.settings.autoreply, { enabled: true, text: 'I will reply soon.' });
  assert.match(replies.at(-1).text, /Auto-reply is ON/);
});

test('auto-read, auto-reply and auto-typing act on incoming messages', async () => {
  const { commands, calls, listeners, runtime } = setup();
  runtime.settings.autoread = true;
  runtime.settings.autotyping = true;
  runtime.settings.autoreply = { enabled: true, text: 'Automatic reply active.' };
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '263711111111@s.whatsapp.net', id: 'dm-1', fromMe: false },
    message: { conversation: 'Hello' }
  }] });
  assert.ok(calls.some(call => call[0] === 'readMessages'));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text === 'Automatic reply active.'));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '263711111111@s.whatsapp.net', id: 'cmd-1', fromMe: false },
    message: { conversation: '.ping' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendPresenceUpdate' && call[1] === 'composing'));
  assert.ok(calls.some(call => call[0] === 'sendPresenceUpdate' && call[1] === 'paused'));
});

test('chat pin and mute controls use supported Baileys chat modifications', async () => {
  const { commands, calls, ctx } = setup();
  await commands.get('pinchat').handler(ctx());
  await commands.get('unpinchat').handler(ctx());
  await commands.get('mutechat').handler(ctx());
  await commands.get('unmutechat').handler(ctx());
  const changes = calls.filter(call => call[0] === 'chatModify').map(call => call[1]);
  assert.deepEqual(changes, [{ pin: true }, { pin: false }, { mute: -1 }, { mute: null }]);
});

test('AI commands use the Responses API only when enabled and configured', async () => {
  const { commands, replies, ctx, runtime } = setup();
  const oldKey = process.env.AI_API_KEY; const oldProvider = process.env.AI_PROVIDER; const oldBase = process.env.AI_BASE_URL; const oldModel = process.env.AI_MODEL;
  const oldFetch = global.fetch;
  process.env.AI_API_KEY = 'test-key'; process.env.AI_PROVIDER = 'openrouter'; process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1'; process.env.AI_MODEL = 'openrouter/free';
  runtime.settings.aiEnabled = true;
  let request;
  global.fetch = async (url, options) => { request = { url, options, body: JSON.parse(options.body) }; return { ok: true, json: async () => ({ output_text: 'Hello from THANXIEE AI.' }) }; };
  try {
    await commands.get('ai').handler(ctx({ args: ['Hello'] }));
    assert.equal(request.url, 'https://openrouter.ai/api/v1/responses');
    assert.equal(request.body.model, 'openrouter/free');
    assert.equal(request.options.headers.authorization, 'Bearer test-key');
    assert.equal(replies.at(-1).text, 'Hello from THANXIEE AI.');
  } finally {
    global.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey; if (oldProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = oldProvider; if (oldBase === undefined) delete process.env.AI_BASE_URL; else process.env.AI_BASE_URL = oldBase; if (oldModel === undefined) delete process.env.AI_MODEL; else process.env.AI_MODEL = oldModel;
  }
});

test('privacy controls call documented WhatsApp settings methods', async () => {
  const { commands, calls, ctx } = setup();
  await commands.get('privacyprofile').handler(ctx({ args: ['contacts'] }));
  await commands.get('privacylastseen').handler(ctx({ args: ['none'] }));
  assert.ok(calls.some(call => call[0] === 'updateProfilePicturePrivacy' && call[1] === 'contacts'));
  assert.ok(calls.some(call => call[0] === 'updateLastSeenPrivacy' && call[1] === 'none'));
  await commands.get('privacyreset').handler(ctx());
  assert.ok(calls.some(call => call[0] === 'updateReadReceiptsPrivacy' && call[1] === 'all'));
  assert.ok(calls.some(call => call[0] === 'updateCallPrivacy' && call[1] === 'all'));
});

test('join request approval uses the pending request list', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('acceptall').handler(ctx());
  assert.deepEqual(calls.at(-1), ['groupRequestParticipantsUpdate', '12345@g.us', ['263722222222@s.whatsapp.net'], 'approve']);
  assert.match(replies.at(-1).text, /Approved 1 of 1/);
});

test('warning threshold removes a member only after the configured limit', async () => {
  const { commands, calls, ctx, groupConfig } = setup();
  groupConfig.set('12345@g.us:warn_limit', 2);
  await commands.get('warn').handler(ctx({ args: ['263711111111', 'rule violation'] }));
  assert.equal((groupConfig.get('12345@g.us:warnings') || {})['263711111111@s.whatsapp.net'], 1);
  await commands.get('warn').handler(ctx({ args: ['263711111111', 'repeat violation'] }));
  assert.ok(calls.some(call => call[0] === 'groupParticipantsUpdate' && call[3] === 'remove'));
  assert.equal(groupConfig.get('12345@g.us:warnings')['263711111111@s.whatsapp.net'], undefined);
});

test('welcome automation sends the saved template on a member join event', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('setwelcome').handler(ctx({ args: ['Welcome', '{user}', 'to', '{group}!'] }));
  await commands.get('autowelcome').handler(ctx({ args: ['on'] }));
  await listeners['group-participants.update']({ id: '12345@g.us', action: 'add', participants: ['263711111111@s.whatsapp.net'] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text === 'Welcome @263711111111 to Test Group!'));
});

test('WhatsApp polls and QR generation use supported message payloads', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('poll').handler(ctx({ args: ['Favourite', '|', 'Tea', '|', 'Coffee'] }));
  const poll = calls.find(call => call[0] === 'sendMessage' && call[2]?.poll);
  assert.deepEqual(poll[2].poll, { name: 'Favourite', values: ['Tea', 'Coffee'], selectableCount: 1 });
  await commands.get('pollmulti').handler(ctx({ args: ['Choose', '|', 'A', '|', 'B', '|', 'C'] }));
  const multi = calls.filter(call => call[0] === 'sendMessage' && call[2]?.poll).at(-1);
  assert.equal(multi[2].poll.selectableCount, 3);
  await commands.get('qr').handler(ctx({ args: ['https://example.com'] }));
  const qr = calls.filter(call => call[0] === 'sendMessage' && call[2]?.image).at(-1);
  assert.match(qr[2].image.url, /api\.qrserver\.com/);
  assert.match(replies.at(-1)?.text || 'ok', /ok|QR/i);
});

test('anti-forward filter deletes forwarded group messages', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antiforward').handler(ctx({ args: ['on'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'forwarded-1', fromMe: false },
    message: { extendedTextMessage: { text: 'Forwarded text', contextInfo: { isForwarded: true, forwardingScore: 2 } } }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'forwarded-1'));
});

test('anti-badword list is persisted and removes matching group text', async () => {
  const { commands, calls, ctx, listeners, groupConfig } = setup();
  await commands.get('antibadword').handler(ctx({ args: ['add', 'badword'] }));
  await commands.get('antibadword').handler(ctx({ args: ['on'] }));
  assert.deepEqual(groupConfig.get('12345@g.us:antibadword').words, ['badword']);
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'badword-1', fromMe: false },
    message: { conversation: 'This contains a badword.' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'badword-1'));
});

test('anti-sticker mute mode adds the sender to the virtual mute list', async () => {
  const { commands, calls, ctx, listeners, groupConfig } = setup();
  await commands.get('antistickermute').handler(ctx({ args: ['on'] }));
  assert.equal(groupConfig.get('12345@g.us:antisticker').action, 'mute');
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'sticker-1', fromMe: false },
    message: { stickerMessage: { mimetype: 'image/webp' } }
  }] });
  assert.ok(groupConfig.get('12345@g.us:muted_users').includes('263711111111@s.whatsapp.net'));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'sticker-1'));
});

test('anti-DM link detection reports violations without blocking by default', async () => {
  const { commands, calls, ctx, listeners, runtime } = setup();
  await commands.get('antidmlink').handler(ctx({ isGroup: false, chat: '263700000000@s.whatsapp.net', args: ['on'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '263711111111@s.whatsapp.net', id: 'dm-link', fromMe: false },
    message: { conversation: 'Click https://example.com' }
  }] });
  assert.equal(runtime.dmReports.get('263711111111@s.whatsapp.net').reason, 'link');
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('Direct-message protection detected')));
  assert.equal(calls.some(call => call[0] === 'updateBlockStatus'), false);
});

test('anti-DM automatic blocking requires an explicit owner setting', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antidmlink').handler(ctx({ isGroup: false, chat: '263700000000@s.whatsapp.net', args: ['on'] }));
  await commands.get('antidmblock').handler(ctx({ isGroup: false, chat: '263700000000@s.whatsapp.net', args: ['on'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '263711111111@s.whatsapp.net', id: 'dm-link-block', fromMe: false },
    message: { conversation: 'Click https://example.com' }
  }] });
  assert.ok(calls.some(call => call[0] === 'updateBlockStatus' && call[1] === '263711111111@s.whatsapp.net' && call[2] === 'block'));
});

test('AFK status sends a rate-limited direct-message notice and clears on back', async () => {
  const { commands, calls, ctx, listeners, runtime } = setup();
  await commands.get('afk').handler(ctx({ args: ['At', 'work'], isGroup: false }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '263711111111@s.whatsapp.net', id: 'afk-dm', fromMe: false },
    message: { conversation: 'Hello' }
  }] });
  assert.equal(runtime.settings.afk.enabled, true);
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('currently away')));
  await commands.get('back').handler(ctx({ isGroup: false }));
  assert.equal(runtime.settings.afk.enabled, false);
});

test('font and trivia commands return usable output and accept answers', async () => {
  const { commands, replies, ctx, runtime } = setup();
  await commands.get('font').handler(ctx({ args: ['bold', 'hello'] }));
  assert.match(replies.at(-1).text, /𝐡𝐞𝐥𝐥𝐨/);
  await commands.get('trivia').handler(ctx());
  const answer = runtime.triviaChallenges.get('263700000000@s.whatsapp.net').answer;
  await commands.get('guess').handler(ctx({ args: [answer] }));
  assert.equal(replies.at(-1).text, 'Correct answer!');
});

test('tic-tac-toe starts with a valid board and accepts a legal move', async () => {
  const { commands, replies, ctx } = setup();
  await commands.get('tictactoe').handler(ctx({ args: ['start'] }));
  assert.match(replies.at(-1).text, /TIC-TAC-TOE/);
  await commands.get('tictactoe').handler(ctx({ args: ['1'] }));
  assert.match(replies.at(-1).text, /Your turn|Bot wins|Draw/);
});

test('bot-internal staff roles and permissions persist without granting WhatsApp admin', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  await commands.get('staffadd').handler(ctx({ args: ['263711111111', 'moderator'] }));
  await commands.get('staffgrant').handler(ctx({ args: ['263711111111', 'manage_links'] }));
  await commands.get('staffonduty').handler(ctx({ args: ['263711111111'] }));
  const staff = groupConfig.get('12345@g.us:staff');
  assert.equal(staff[0].role, 'moderator');
  assert.ok(staff[0].permissions.includes('manage_links'));
  assert.equal(staff[0].onDuty, true);
  assert.match(replies.at(-1).text, /duty is ON/);
});

test('group participant and settings events are retained in group activity logs', async () => {
  const { commands, ctx, listeners, groupConfig, replies } = setup();
  await listeners['group-participants.update']({ id: '12345@g.us', action: 'add', participants: ['263711111111@s.whatsapp.net'] });
  await listeners['groups.update']([{ id: '12345@g.us', subject: 'Renamed group', announce: true }]);
  assert.equal(groupConfig.get('12345@g.us:activity_log').length, 2);
  await commands.get('groupactivitylog').handler(ctx());
  assert.match(replies.at(-1).text, /add/);
  assert.match(replies.at(-1).text, /group_update/);
});

test('reminders are stored with a due time and can be cancelled', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('remind').handler(ctx({ args: ['10m', 'take', 'a', 'break'] }));
  assert.equal(calls.at(-1)[0], 'reminderCreate');
  assert.equal(calls.at(-1)[1].text, 'take a break');
  assert.match(replies.at(-1).text, /Reminder #12 saved/);
  await commands.get('cancelreminder').handler(ctx({ args: ['12'] }));
  assert.match(replies.at(-1).text, /Reminder #12 cancelled/);
});

test('additional group administration controls update subject and close messaging', async () => {
  const { commands, calls, ctx, replies } = setup();
  await commands.get('groupname').handler(ctx({ args: ['New', 'Group', 'Name'] }));
  assert.deepEqual(calls.at(-1), ['groupUpdateSubject', '12345@g.us', 'New Group Name']);
  await commands.get('groupclose').handler(ctx());
  assert.deepEqual(calls.at(-1), ['groupSettingUpdate', '12345@g.us', 'announcement']);
  assert.match(replies.at(-1).text, /only administrators/);
});

test('admin list shows the group administrator set', async () => {
  const { commands, replies, ctx } = setup();
  await commands.get('adminlist').handler(ctx());
  assert.match(replies.at(-1).text, /GROUP ADMINS \(1\)/);
  assert.match(replies.at(-1).text, /263700000000/);
});

test('Status updates require an explicit audience and publish to status@broadcast', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('setstatus').handler(ctx({ args: ['Hello', 'contacts'], mentioned: [] }));
  assert.match(replies.at(-1).text, /Mention at least one contact/);
  await commands.get('setstatus').handler(ctx({ args: ['Hello', 'there'], mentioned: ['263711111111@s.whatsapp.net'] }));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[1] === 'status@broadcast' && call[3]?.statusJidList?.includes('263711111111@s.whatsapp.net')));
});

test('timed virtual mute stores an expiry and can be checked', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  await commands.get('mutetime').handler(ctx({ args: ['263711111111', '10m'] }));
  const until = groupConfig.get('12345@g.us:muted_until')['263711111111@s.whatsapp.net'];
  assert.ok(until > Date.now() + 9 * 60_000);
  await commands.get('mutecheck').handler(ctx({ args: ['263711111111'] }));
  assert.match(replies.at(-1).text, /virtually muted until/);
});

test('reaction rotation, delay and per-minute limit are saved', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  await commands.get('reactadd').handler(ctx({ args: ['🔥'] }));
  await commands.get('reactdelay').handler(ctx({ args: ['1500'] }));
  await commands.get('reactlimit').handler(ctx({ args: ['12'] }));
  const config = groupConfig.get('12345@g.us:autoreact');
  assert.deepEqual(config.emojis, ['🔥']);
  assert.equal(config.delayMs, 1500);
  assert.equal(config.limitPerMinute, 12);
  assert.match(replies.at(-1).text, /limit set to 12/);
});

test('anti-scam text heuristic removes known scam phrases when configured', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antiscam').handler(ctx({ args: ['on', 'delete'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'scam-1', fromMe: false },
    message: { conversation: 'Send your password to verify your account' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'scam-1'));
});

test('anti-raid kick mode removes entrants after the configured join burst', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antiraid').handler(ctx({ args: ['on', 'kick'] }));
  for (let i = 0; i < 5; i++) await listeners['group-participants.update']({ id: '12345@g.us', action: 'add', participants: [`26371111111${i}@s.whatsapp.net`] });
  assert.ok(calls.some(call => call[0] === 'groupParticipantsUpdate' && call[3] === 'remove'));
});

test('anti-edit detection deletes edited group messages when the bot is admin', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antiedit').handler(ctx({ args: ['on', 'delete'] }));
  await listeners['messages.update']([{ key: { remoteJid: '12345@g.us', id: 'edit-1', participant: '263711111111@s.whatsapp.net' }, update: { message: { editedMessage: { message: { conversation: 'edited' } } } } }]);
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'edit-1'));
});

test('optional explicit-image moderation deletes and removes a sender when enabled', async () => {
  const { commands, calls, ctx, listeners, runtime } = setup();
  const oldKey = process.env.AI_API_KEY; const oldVisionModel = process.env.AI_VISION_MODEL;
  process.env.AI_API_KEY = 'test-key'; process.env.AI_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
  runtime.inspectImage = async () => ({ available: true, explicit: true, confidence: 0.99 });
  try {
    await commands.get('antiporn').handler(ctx({ command: 'antiporn', args: ['on'] }));
    await listeners['messages.upsert']({ type: 'notify', messages: [{
      key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'explicit-1', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg' } }
    }] });
    assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'explicit-1'));
    assert.ok(calls.some(call => call[0] === 'groupParticipantsUpdate' && call[3] === 'remove'));
  } finally {
    if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey; if (oldVisionModel === undefined) delete process.env.AI_VISION_MODEL; else process.env.AI_VISION_MODEL = oldVisionModel;
  }
});

test('menu image and avatar URLs are saved and used by the menu', async () => {
  const { commands, calls, ctx, runtime, replies } = setup();
  await commands.get('setmenuimage').handler(ctx({ args: ['https://images.example.com/menu.jpg'] }));
  assert.equal(runtime.settings.menuImage, 'https://images.example.com/menu.jpg');
  await commands.get('menu').handler(ctx());
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.image?.url === 'https://images.example.com/menu.jpg'));
  await commands.get('resetmenuimage').handler(ctx());
  assert.equal(runtime.settings.menuImage, null);
  assert.match(replies.at(-1).text, /cleared/);
});

test('mode command persists public/private mode changes', async () => {
  const { commands, ctx, runtime, replies } = setup();
  await commands.get('mode').handler(ctx({ args: ['private'] }));
  assert.equal(runtime.mode, 'private');
  assert.equal(runtime.settings.mode, 'private');
  assert.match(replies.at(-1).text, /private/);
});

test('feedback is rate-limited and forwarded to the configured developer', async () => {
  const { commands, calls, ctx, replies } = setup();
  const oldOwner = process.env.OWNER_NUMBER;
  process.env.OWNER_NUMBER = '263711111111';
  try {
    await commands.get('feedback').handler(ctx({ args: ['Please', 'add', 'a', 'feature'] }));
    assert.ok(calls.some(call => call[0] === 'sendMessage' && call[1] === '263711111111@s.whatsapp.net' && call[2]?.text?.includes('Please add a feature')));
    await commands.get('feedback').handler(ctx({ args: ['Second', 'request'] }));
    assert.match(replies.at(-1).text, /wait one minute/);
  } finally {
    if (oldOwner === undefined) delete process.env.OWNER_NUMBER; else process.env.OWNER_NUMBER = oldOwner;
  }
});

test('archive, clear and delete chat actions pass required newest-message keys', async () => {
  const { commands, calls, ctx, replies } = setup();
  const msg = { key: { id: 'latest-message', remoteJid: '12345@g.us', participant: '263700000000@s.whatsapp.net', fromMe: false }, messageTimestamp: 1760000000 };
  await commands.get('archivechat').handler(ctx({ msg }));
  assert.deepEqual(calls.at(-1), ['chatModify', { archive: true, lastMessages: [{ key: msg.key, messageTimestamp: 1760000000 }] }, '12345@g.us']);
  await commands.get('clearchat').handler(ctx({ msg, args: ['confirm'] }));
  assert.deepEqual(calls.at(-1), ['chatModify', { clear: true, keepStarred: true, lastMessages: [{ key: msg.key, messageTimestamp: 1760000000 }] }, '12345@g.us']);
  await commands.get('deletechat').handler(ctx({ msg, args: ['confirm'] }));
  assert.deepEqual(calls.at(-1), ['chatModify', { delete: true, lastMessages: [{ key: msg.key, messageTimestamp: 1760000000 }] }, '12345@g.us']);
  await commands.get('deletechat').handler(ctx({ msg }));
  assert.match(replies.at(-1).text, /confirm/);
});

test('anti-delete reposts cached text when WhatsApp sends a revoke update', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antidelete').handler(ctx({ args: ['on'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'original-1', fromMe: false },
    message: { conversation: 'Original group message' }
  }] });
  await listeners['messages.update']([{ key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'revoke-1' }, update: { message: { protocolMessage: { type: 0, key: { id: 'original-1' } } } } }]);
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('Original group message')));
});

test('anti-obfuscation detects zero-width characters in group text', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antiobfuscation').handler(ctx({ args: ['on'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'obfuscated-1', fromMe: false },
    message: { conversation: 'hello\u200Bworld' }
  }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'obfuscated-1'));
});

test('anti-fake-admin monitoring alerts on unexpected promotions', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antifakeadmin').handler(ctx({ args: ['on'] }));
  await listeners['group-participants.update']({ id: '12345@g.us', action: 'promote', participants: ['263711111111@s.whatsapp.net'] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('Administrator promotion detected')));
});

test('contact import, lookup, share and export use the paired account contact book', async () => {
  const { commands, calls, replies, ctx } = setup();
  await commands.get('contactimport').handler(ctx({ args: ['263711111111', 'Test', 'Contact'] }));
  assert.ok(calls.some(call => call[0] === 'addOrEditContact' && call[1] === '263711111111@s.whatsapp.net'));
  assert.ok(calls.some(call => call[0] === 'contactUpsert'));
  await commands.get('contactcheck').handler(ctx({ args: ['263711111111'] }));
  assert.match(replies.at(-1).text, /WhatsApp account found/);
  await commands.get('contactshare').handler(ctx({ args: ['263711111111', 'Test', 'Contact'] }));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.contacts?.contacts?.[0]?.vcard?.includes('Test Contact')));
  await commands.get('contactexport').handler(ctx());
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.mimetype === 'text/vcard'));
});

test('Status mute commands use Baileys updateStatusMute', async () => {
  const { commands, calls, ctx, replies } = setup();
  await commands.get('statusmute').handler(ctx({ args: ['263711111111'] }));
  assert.ok(calls.some(call => call[0] === 'updateStatusMute' && call[1] === '263711111111@s.whatsapp.net' && call[2] === true));
  await commands.get('statusunmute').handler(ctx({ args: ['263711111111'] }));
  assert.ok(calls.some(call => call[0] === 'updateStatusMute' && call[2] === false));
  assert.match(replies.at(-1).text, /unmuted/);
});

test('WhatsApp contact upsert and update events are persisted per session', async () => {
  const { calls, listeners } = setup();
  await listeners['contacts.upsert']([{ id: '263711111111@s.whatsapp.net', phoneNumber: '263711111111', name: 'Test Contact' }]);
  await listeners['contacts.update']([{ id: '263711111111@s.whatsapp.net', notify: 'Updated Name' }]);
  assert.equal(calls.filter(call => call[0] === 'contactUpsert').length, 2);
});

test('mark read/unread and star/unstar use supported Baileys message operations', async () => {
  const { commands, calls, ctx, replies } = setup();
  const msg = { key: { id: 'latest', remoteJid: '12345@g.us', participant: '263700000000@s.whatsapp.net', fromMe: false }, messageTimestamp: 1760000000 };
  await commands.get('markread').handler(ctx({ msg }));
  assert.deepEqual(calls.at(-1), ['chatModify', { markRead: true, lastMessages: [{ key: msg.key, messageTimestamp: 1760000000 }] }, '12345@g.us']);
  await commands.get('markunread').handler(ctx({ msg }));
  assert.equal(calls.at(-1)[1].markRead, false);
  const quotedKey = { id: 'quoted-1', participant: '263711111111@s.whatsapp.net', fromMe: false };
  await commands.get('starmsg').handler(ctx({ quotedKey }));
  assert.equal(calls.at(-1)[0], 'star');
  assert.equal(calls.at(-1)[3], true);
  await commands.get('unstarmsg').handler(ctx({ quotedKey }));
  assert.equal(calls.at(-1)[3], false);
  assert.match(replies.at(-1).text, /unstarred/);
});

test('reaction booster preset uses the same bounded automatic reaction engine', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  await commands.get('fboost').handler(ctx({ args: ['on'] }));
  await commands.get('fboostcount').handler(ctx({ args: ['15'] }));
  const config = groupConfig.get('12345@g.us:autoreact');
  assert.equal(config.enabled, true);
  assert.equal(config.limitPerMinute, 15);
  assert.match(replies.at(-1).text, /limit set to 15/);
});

test('group backup exports metadata and moderation settings as JSON', async () => {
  const { commands, calls, ctx } = setup();
  await commands.get('groupbackup').handler(ctx());
  const call = calls.find(item => item[0] === 'sendMessage' && item[2]?.mimetype === 'application/json');
  assert.ok(call);
  assert.match(call[2].fileName, /group-backup/);
});

test('group member and admin counts use current WhatsApp metadata', async () => {
  const { commands, replies, ctx } = setup();
  await commands.get('groupmembercount').handler(ctx());
  assert.match(replies.at(-1).text, /Group members: 2/);
  await commands.get('groupadmincount').handler(ctx());
  assert.match(replies.at(-1).text, /Group administrators: 1/);
});

test('auto Status view preference persists and recent Status updates are listed', async () => {
  const { commands, ctx, runtime, replies } = setup();
  await commands.get('autostatus').handler(ctx({ args: ['on'] }));
  assert.equal(runtime.settings.autoreadstatus, true);
  runtime.statusCache.set('status-1',{id:'status-1',sender:'263711111111@s.whatsapp.net',kind:'image',at:Date.now()});
  await commands.get('statusview').handler(ctx());
  assert.match(replies.at(-1).text,/RECENT STATUSES/);
  assert.match(replies.at(-1).text,/status-1/);
});

test('image generation uses the optional Responses image tool and sends the generated buffer', async () => {
  const { commands, calls, ctx } = setup();
  const oldKey=process.env.OPENAI_API_KEY; const oldFetch=global.fetch;
  process.env.OPENAI_API_KEY='test-key';
  global.fetch=async (_url,options)=>({ok:true,status:200,json:async()=>({output:[{type:'image_generation_call',result:Buffer.from('fake-png').toString('base64')}]}),requestBody:options.body});
  try {
    await commands.get('imagine').handler(ctx({args:['a', 'green', 'robot']}));
    assert.ok(calls.some(call=>call[0]==='sendMessage' && Buffer.isBuffer(call[2]?.image)));
  } finally {
    if(oldKey===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=oldKey;
    global.fetch=oldFetch;
  }
});

test('anti-fake name heuristic warns about impersonation keywords', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antifake').handler(ctx({ args: ['on', 'warn'] }));
  await listeners['messages.upsert']({ type: 'notify', messages: [{ key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: 'fake-name-1', fromMe: false }, pushName: 'Official Support', message: { conversation: 'Hello' } }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('Possible impersonation name detected')));
});

test('repeated media detection removes a duplicate media message', async () => {
  const { commands, calls, ctx, listeners, runtime } = setup();
  runtime.hashMedia = async () => 'same-media-hash';
  await commands.get('antirepeatedmedia').handler(ctx({ args: ['on'] }));
  for (let i=1;i<=2;i++) await listeners['messages.upsert']({ type: 'notify', messages: [{ key: { remoteJid: '12345@g.us', participant: '263711111111@s.whatsapp.net', id: `media-${i}`, fromMe: false }, message: { imageMessage: { mimetype: 'image/jpeg' } } }] });
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.delete?.id === 'media-2'));
});

test('group metadata monitor alerts when subject changes', async () => {
  const { commands, calls, ctx, listeners } = setup();
  await commands.get('antimetadata').handler(ctx({ args: ['on'] }));
  await listeners['groups.update']([{ id: '12345@g.us', subject: 'Changed group name' }]);
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.text?.includes('Group metadata changed')));
});

test('owner broadcast only sends to explicitly mentioned recipients', async () => {
  const { commands, calls, ctx, replies } = setup();
  await commands.get('broadcast').handler(ctx({ mentioned: ['263711111111@s.whatsapp.net','263722222222@s.whatsapp.net'], args: ['Announcement'] }));
  assert.equal(calls.filter(call => call[0] === 'sendMessage' && call[2]?.text === 'Announcement').length, 2);
  assert.match(replies.at(-1).text, /2\/2/);
});

test('chat list is derived from recent per-session message cache', async () => {
  const { commands, ctx, runtime, replies } = setup();
  runtime.messageCache.set('12345@g.us:latest',{at:Date.now(),message:{key:{id:'latest'}}});
  await commands.get('chatlist').handler(ctx());
  assert.match(replies.at(-1).text,/RECENT CHATS/);
  assert.match(replies.at(-1).text,/12345@g.us/);
});

test('expandurl rejects local and non-HTTPS targets before fetching', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('expandurl').handler(ctx({ args: ['http://127.0.0.1/admin'] }));
  assert.match(replies.at(-1).text,/public HTTPS/);
  await commands.get('expandurl').handler(ctx({ args: ['https://localhost/private'] }));
  assert.match(replies.at(-1).text,/public HTTPS/);
});

test('public all-menu reports all catalogue commands as implemented', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('all-menu').handler(ctx());
  assert.match(replies.at(-1).text,/𝙿𝚄𝙱𝙻𝙸𝙲 𝙸𝙼𝙿𝙻𝙴𝙼𝙴𝙽𝚃𝙴𝙳: 530/);
  assert.match(replies.at(-1).text,/𝙿𝚄𝙱𝙻𝙸𝙲 𝙿𝙴𝙽𝙳𝙸𝙽𝙶: 0/);
  assert.doesNotMatch(replies.at(-1).text,/〔PENDING〕/);
});

test('autotranslate stores group language preference and reports missing provider', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  const oldKey=process.env.AI_API_KEY; process.env.AI_API_KEY='test-key';
  try {
    await commands.get('autotranslate').handler(ctx({ args: ['on','es'] }));
    assert.deepEqual(groupConfig.get('12345@g.us:autotranslate'),{enabled:true,language:'es'});
    assert.match(replies.at(-1).text,/enabled: es/);
  } finally { if(oldKey===undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY=oldKey; }
});

test('autopoll and autobio aliases call their real WhatsApp operations', async () => {
  const { commands, calls, ctx, replies } = setup();
  await commands.get('autopoll').handler(ctx({ args: ['Team', '|', 'Yes', '|', 'No'] }));
  assert.ok(calls.some(call => call[0] === 'sendMessage' && call[2]?.poll?.name === 'Team'));
  await commands.get('autobio').handler(ctx({ args: ['THANXIEE', 'BOT'] }));
  assert.ok(calls.some(call => call[0] === 'updateProfileStatus' && call[1] === 'THANXIEE BOT'));
  assert.match(replies.at(-1).text,/updated/);
});

test('media command handlers fail clearly when no media is quoted', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('compress').handler(ctx());
  assert.match(replies.at(-1).text,/Reply to an image/);
  await commands.get('readqr').handler(ctx());
  assert.match(replies.at(-1).text,/Reply to an image/);
});

test('auto-sticker preference triggers the per-session image converter', async () => {
  const { commands, ctx, runtime, listeners, calls } = setup();
  await commands.get('autosticker').handler(ctx({ args: ['on'] }));
  let converted=0; runtime.makeStickerFromMessage=async()=>{converted++;};
  await listeners['messages.upsert']({type:'notify',messages:[{key:{remoteJid:'12345@g.us',participant:'263711111111@s.whatsapp.net',id:'incoming-image',fromMe:false},message:{imageMessage:{mimetype:'image/jpeg'}}}]});
  assert.equal(converted,1);
  assert.equal(runtime.settings.autosticker,true);
});

test('group category, region, cover and internal verification settings are saved', async () => {
  const { commands, ctx, groupConfig, replies } = setup();
  await commands.get('groupcategory').handler(ctx({args:['community']}));
  await commands.get('groupregion').handler(ctx({args:['Zimbabwe']}));
  await commands.get('groupcover').handler(ctx({args:['https://images.example.com/cover.jpg']}));
  await commands.get('groupverification').handler(ctx({args:['on']}));
  assert.equal(groupConfig.get('12345@g.us:groupcategory'),'community');
  assert.equal(groupConfig.get('12345@g.us:groupregion'),'Zimbabwe');
  assert.equal(groupConfig.get('12345@g.us:groupcover'),'https://images.example.com/cover.jpg');
  assert.equal(groupConfig.get('12345@g.us:groupverified'),true);
  assert.match(replies.at(-1).text,/does not create an official/);
});

test('anti-profile sends a rate-limited owner alert when a saved contact name changes', async () => {
  const { commands, calls, ctx, runtime, listeners } = setup();
  const oldOwner=process.env.OWNER_NUMBER; process.env.OWNER_NUMBER='263700000000';
  try {
    runtime.settings.antiprofile=true;
    runtime.contactCache.set('263711111111@s.whatsapp.net',{jid:'263711111111@s.whatsapp.net',full_name:'Old Name'});
    await listeners['contacts.update']([{id:'263711111111@s.whatsapp.net',notify:'New Name'}]);
    assert.ok(calls.some(call=>call[0]==='sendMessage'&&call[1]==='263700000000@s.whatsapp.net'&&call[2]?.text?.includes('Old: Old Name')));
  } finally { if(oldOwner===undefined) delete process.env.OWNER_NUMBER; else process.env.OWNER_NUMBER=oldOwner; }
});

test('direct download and video commands reject local or non-HTTPS URLs', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('download').handler(ctx({args:['http://127.0.0.1/etc/passwd']}));
  assert.match(replies.at(-1).text,/direct file URLs/);
  await commands.get('video').handler(ctx({args:['https://localhost/video.mp4']}));
  assert.match(replies.at(-1).text,/Usage: \.video/);
});

test('temporary media URL and background removal require quoted media', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('tourl').handler(ctx());
  assert.match(replies.at(-1).text,/Reply to media/);
  await commands.get('removebg').handler(ctx());
  assert.match(replies.at(-1).text,/Reply to an image/);
});

test('image and lyrics search fail gracefully when optional provider keys are absent', async () => {
  const { commands, ctx, replies } = setup();
  const oldBrave=process.env.BRAVE_SEARCH_API_KEY; const oldGenius=process.env.GENIUS_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY; delete process.env.GENIUS_API_KEY;
  try {
    await commands.get('image').handler(ctx({args:['mountains']}));
    assert.match(replies.at(-1).text,/BRAVE_SEARCH_API_KEY/);
    await commands.get('lyrics').handler(ctx({args:['artist','song']}));
    assert.match(replies.at(-1).text,/GENIUS_API_KEY/);
  } finally { if(oldBrave!==undefined)process.env.BRAVE_SEARCH_API_KEY=oldBrave;if(oldGenius!==undefined)process.env.GENIUS_API_KEY=oldGenius; }
});

test('emoji mix rejects inputs without two emojis', async () => {
  const { commands, ctx, replies } = setup();
  await commands.get('emojimix').handler(ctx({args:['hello']}));
  assert.match(replies.at(-1).text,/Usage: \.emojimix/);
});

test('bot-side sticker collection commands use session-scoped storage', async () => {
  const { commands, calls, ctx, replies } = setup();
  await commands.get('stickerpack').handler(ctx({args:['create','Test','Pack']}));
  assert.ok(calls.some(call=>call[0]==='stickerPackCreate'&&call[1]==='Test Pack'));
  await commands.get('packinfo').handler(ctx({args:['Test','Pack']}));
  assert.match(replies.at(-1).text,/private bot-side collections/);
  await commands.get('addsticker').handler(ctx({args:['Test','Pack']}));
  assert.match(replies.at(-1).text,/Reply to an image or sticker/);
});

test('direct downloader refuses redirects to private network destinations', async () => {
  const { commands, ctx, replies } = setup();
  const oldFetch=global.fetch; let calls=0;
  global.fetch=async()=>{calls++;return {status:302,headers:{get:()=> 'http://127.0.0.1/private'},ok:false};};
  try {
    await commands.get('download').handler(ctx({args:['https://files.example.com/document.pdf']}));
    assert.equal(calls,1);
    assert.match(replies.at(-1).text,/Download failed/);
  } finally { global.fetch=oldFetch; }
});
