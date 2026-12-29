'use strict';

const crypto = require('node:crypto');

const STATE_KEY = 'shadow_enforcement_v1';
const MAX_CASES = 300;
const MAX_LOG = 500;
const MAX_MASS_TARGETS = 5;
const DURATION_RE = /^(\d{1,4})(m|h|d)$/i;

function sameJid(a, b) {
  return Boolean(a && b && String(a).split('@')[0].split(':')[0] === String(b).split('@')[0].split(':')[0]);
}
function normalizeTarget(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{8,15}$/.test(raw)) return `${raw}@s.whatsapp.net`;
  if (/^\d{8,15}@(s\.whatsapp\.net|c\.us)$/i.test(raw)) return `${raw.split('@')[0]}@s.whatsapp.net`;
  if (/^[a-z0-9._-]{6,80}@lid$/i.test(raw)) return raw;
  return null;
}
function parseDuration(value) {
  const match = DURATION_RE.exec(String(value || ''));
  if (!match) return null;
  const n = Number(match[1]);
  const factor = { m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2].toLowerCase()];
  const ms = n * factor;
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 30 * 86_400_000 ? ms : null;
}
function freshState() {
  return {
    version: 1, cases: [], watchlist: [], flags: {}, trusted: [], threatLevels: {},
    blacklist: [], permanentBans: [], timedBans: {}, softMutes: {},
    automation: { autoban: false, autosuspend: false, flagThreshold: 5 }, actionLog: []
  };
}
function cleanState(input) {
  const base = freshState();
  const value = input && typeof input === 'object' ? input : {};
  return {
    ...base, ...value,
    cases: Array.isArray(value.cases) ? value.cases.slice(-MAX_CASES) : [],
    watchlist: Array.isArray(value.watchlist) ? value.watchlist.slice(-500) : [],
    flags: value.flags && typeof value.flags === 'object' ? value.flags : {},
    trusted: Array.isArray(value.trusted) ? value.trusted.slice(-500) : [],
    threatLevels: value.threatLevels && typeof value.threatLevels === 'object' ? value.threatLevels : {},
    blacklist: Array.isArray(value.blacklist) ? value.blacklist.slice(-500) : [],
    permanentBans: Array.isArray(value.permanentBans) ? value.permanentBans.slice(-500) : [],
    timedBans: value.timedBans && typeof value.timedBans === 'object' ? value.timedBans : {},
    softMutes: value.softMutes && typeof value.softMutes === 'object' ? value.softMutes : {},
    automation: { ...base.automation, ...(value.automation || {}) },
    actionLog: Array.isArray(value.actionLog) ? value.actionLog.slice(-MAX_LOG) : []
  };
}
function caseId() { return `SC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`; }
function safeText(value, max = 500) { return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max); }

function installShadowEnforcement({ register, sock, runtime, requireGroupAdminAndBot, requireBotAdmin, safeReplyError }) {
  if (!runtime.groupSettings) throw new Error('Shadow Enforcement requires persistent group settings.');

  async function load(group) {
    return cleanState(await runtime.groupSettings.get(group, STATE_KEY));
  }
  async function save(group, state) {
    state.updatedAt = new Date().toISOString();
    await runtime.groupSettings.set(group, STATE_KEY, cleanState(state));
  }
  function log(state, action, actor, target, details = {}) {
    state.actionLog.push({ id: crypto.randomUUID(), action, actor, target: target || null, details, at: new Date().toISOString() });
    state.actionLog = state.actionLog.slice(-MAX_LOG);
  }
  function targetFrom(ctx, index = 0) {
    return normalizeTarget(ctx.mentioned?.[0] || ctx.quotedSender || ctx.args?.[index]);
  }
  function reasonFrom(ctx, durationToken = null, defaultValue = '') {
    const mentionTokens = new Set((ctx.mentioned || []).map(jid => `@${String(jid).split('@')[0]}`));
    const parts = (ctx.args || []).filter(token => {
      const value = String(token);
      if (durationToken && value === durationToken) return false;
      if (mentionTokens.has(value)) return false;
      if (/^@[^\s]+$/.test(value) || /^\d{8,15}$/.test(value)) return false;
      return true;
    });
    return safeText(parts.join(' ').trim() || defaultValue, 500);
  }
  function usage(ctx, text) { return ctx.reply(`Usage: ${runtime.prefix}${ctx.command} ${text}`); }
  async function privateReply(ctx, text) {
    try {
      await sock.sendMessage(ctx.sender, { text });
      return ctx.reply('Protected moderation details have been sent to your private chat.');
    } catch {
      return ctx.reply('I could not deliver a private message. Open a direct chat with the bot and retry; no case details were posted here.');
    }
  }
  function ensureGroup(ctx) {
    if (!ctx.isGroup || !String(ctx.chat).endsWith('@g.us')) throw new Error('This command only works in a group.');
  }
  async function ensureTarget(group, target, allowAdmin = false) {
    if (!target) throw new Error('Mention a member, reply to their message, or provide a valid WhatsApp number.');
    const meta = await sock.groupMetadata(group);
    const member = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => sameJid(id, target)));
    if (!member) throw new Error('That account is not currently a member of this group.');
    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
    if (botIds.some(id => sameJid(id, target))) throw new Error('The bot account cannot be targeted.');
    if ((member.admin || member.isAdmin) && !allowAdmin) throw new Error('For safety, this workflow cannot target a group administrator.');
    if (runtime.isOwner?.(target)) throw new Error('The paired account owner is protected from enforcement actions.');
    return { meta, member };
  }
  async function removeMember(group, target) {
    await requireBotAdmin({ isGroup: true, chat: group });
    const result = await sock.groupParticipantsUpdate(group, [target], 'remove');
    const row = Array.isArray(result) ? result[0] : result;
    if (row?.status && !['200', 'success'].includes(String(row.status).toLowerCase())) throw new Error(`WhatsApp rejected the removal (status ${row.status}).`);
    return result;
  }
  async function addCase(ctx, state, target, type, reason) {
    const row = {
      id: caseId(), type, status: 'open', target: target || null,
      reporter: ctx.sender, reason: safeText(reason, 500),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      evidence: [], actions: []
    };
    state.cases.push(row);
    state.cases = state.cases.slice(-MAX_CASES);
    log(state, `${type}_created`, ctx.sender, target, { caseId: row.id });
    return row;
  }
  function getCase(state, id) { return state.cases.find(row => row.id.toLowerCase() === String(id || '').toLowerCase()); }
  function riskScore(state, target) {
    if (state.trusted.some(jid => sameJid(jid, target))) return 0;
    const flags = Number(state.flags[target] || 0);
    const openCases = state.cases.filter(c => c.target && sameJid(c.target, target) && c.status !== 'closed').length;
    const watched = state.watchlist.some(row => sameJid(row.jid, target));
    const threat = ({ low: 5, medium: 15, high: 30, critical: 45 })[state.threatLevels[target]] || 0;
    return Math.min(100, flags * 8 + openCases * 12 + (watched ? 15 : 0) + threat);
  }
  async function addGlobalBan(target, actor, reason) {
    const current = Array.isArray(runtime.settings.shadow_global_bans) ? runtime.settings.shadow_global_bans : [];
    const next = current.filter(row => !sameJid(row.jid, target));
    next.push({ jid: target, actor, reason: safeText(reason, 300), at: new Date().toISOString() });
    await runtime.setSetting('shadow_global_bans', next.slice(-500));
  }
  async function removeGlobalBan(target) {
    const current = Array.isArray(runtime.settings.shadow_global_bans) ? runtime.settings.shadow_global_bans : [];
    await runtime.setSetting('shadow_global_bans', current.filter(row => !sameJid(row.jid, target)));
  }
  function isGlobalBanned(target) {
    const candidates = Array.isArray(target) ? target : [target];
    return (runtime.settings.shadow_global_bans || []).some(row => candidates.some(candidate => sameJid(row.jid, candidate)));
  }

  register('report', 'Create a protected moderation report for a group member', async ctx => {
    try {
      ensureGroup(ctx);
      const target = targetFrom(ctx);
      const reason = reasonFrom(ctx);
      if (!target || reason.length < 4) return usage(ctx, '@member reason (or reply to a member with a reason)');
      const { member } = await ensureTarget(ctx.chat, target, true);
      const state = await load(ctx.chat);
      const row = await addCase(ctx, state, target, 'report', reason);
      await save(ctx.chat, state);
      return ctx.reply(`Report recorded as ${row.id}. Target: @${String(member.id || target).split('@')[0]}. A moderator can review it with ${runtime.prefix}casefile ${row.id}.`, { mentions: [member.id || target] });
    } catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('reports', 'List recent open moderation reports', async ctx => {
    try { ensureGroup(ctx); const state = await load(ctx.chat); const rows = state.cases.filter(c => c.status !== 'closed').slice(-20).reverse(); return privateReply(ctx, rows.length ? `OPEN MODERATION CASES (${rows.length})\n${rows.map(c => `${c.id} · ${c.type} · ${c.target || 'No target'} · ${c.status} · ${c.reason.slice(0,90)}`).join('\n')}` : 'There are no open moderation cases.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('investigate', 'Open or inspect an investigation case', async ctx => {
    try {
      ensureGroup(ctx);
      if (/^SC-[A-F0-9]{6}$/i.test(ctx.args[0] || '')) {
        const state = await load(ctx.chat); const row = getCase(state, ctx.args[0]);
        return privateReply(ctx, row ? `${row.id} · ${row.status}\nType: ${row.type}\nTarget: ${row.target || 'None'}\nReason: ${row.reason}\nCreated: ${row.createdAt}` : 'Case not found in this group.');
      }
      const target = targetFrom(ctx); const reason = reasonFrom(ctx);
      if (!target || reason.length < 4) return usage(ctx, '@member reason');
      await ensureTarget(ctx.chat, target, true);
      const state = await load(ctx.chat); const row = await addCase(ctx, state, target, 'investigation', reason);
      row.status = 'investigating'; await save(ctx.chat, state);
      return ctx.reply(`Investigation ${row.id} opened for ${target}. No enforcement action was taken.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('casefile', 'Show a complete moderation case file', async ctx => {
    try { ensureGroup(ctx); const id = ctx.args[0]; if (!id) return usage(ctx, 'SC-XXXXXX'); const state = await load(ctx.chat); const row = getCase(state, id); if (!row) return ctx.reply('Case not found in this group.'); return privateReply(ctx, `CASE FILE ${row.id}\nType: ${row.type}\nStatus: ${row.status}\nTarget: ${row.target || 'None'}\nReporter: ${row.reporter}\nReason: ${row.reason}\nCreated: ${row.createdAt}\nUpdated: ${row.updatedAt}\nActions: ${row.actions.length ? row.actions.map(a => `${a.action} by ${a.actor} at ${a.at}`).join('\n') : 'None'}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('modcase', 'Update a moderation case status', async ctx => {
    try { ensureGroup(ctx); const id = ctx.args[0]; const status = String(ctx.args[1] || '').toLowerCase(); if (!id || !['open','investigating','closed'].includes(status)) return usage(ctx, 'SC-XXXXXX open|investigating|closed'); await requireGroupAdminAndBot(ctx); const state = await load(ctx.chat); const row = getCase(state, id); if (!row) return ctx.reply('Case not found in this group.'); row.status = status; row.updatedAt = new Date().toISOString(); log(state, 'case_status_changed', ctx.sender, row.target, { caseId: row.id, status }); await save(ctx.chat, state); return ctx.reply(`${row.id} status changed to ${status}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('watchlist', 'Manage or view the group moderation watchlist', async ctx => {
    try {
      ensureGroup(ctx); const state = await load(ctx.chat); const action = String(ctx.args[0] || 'list').toLowerCase();
      if (action === 'list') return privateReply(ctx, state.watchlist.length ? `WATCHLIST (${state.watchlist.length})\n${state.watchlist.slice(-50).map(r => `${r.jid} · ${r.reason} · ${r.at}`).join('\n')}` : 'Watchlist is empty.');
      await requireGroupAdminAndBot(ctx);
      if (action === 'remove' || action === 'delete') { const target = normalizeTarget(ctx.args[1] || ctx.mentioned?.[0] || ctx.quotedSender); if (!target) return usage(ctx, 'remove @member'); state.watchlist = state.watchlist.filter(r => !sameJid(r.jid, target)); log(state, 'watchlist_removed', ctx.sender, target); await save(ctx.chat, state); return ctx.reply('Member removed from the watchlist.'); }
      const target = targetFrom(ctx, action === 'add' ? 1 : 0); if (!target) return usage(ctx, '@member [reason]'); const { member } = await ensureTarget(ctx.chat, target, true); const reason = safeText(ctx.args.filter((token, i) => !(i === 0 && ['add','watch'].includes(String(token).toLowerCase())) && !/^@[^\s]+$/.test(String(token)) && !/^\d{8,15}$/.test(String(token))).join(' ') || 'Moderator review requested', 300); state.watchlist = state.watchlist.filter(r => !sameJid(r.jid, target)); state.watchlist.push({ jid: member.id || target, reason, actor: ctx.sender, at: new Date().toISOString() }); log(state, 'watchlist_added', ctx.sender, target, { reason }); await save(ctx.chat, state); return ctx.reply(`Added ${target} to the moderation watchlist. This does not restrict the member.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('flaguser', 'Record a moderator flag against a group member', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); const reason = reasonFrom(ctx); if (!target || reason.length < 4) return usage(ctx, '@member reason'); await ensureTarget(ctx.chat, target, false); const state = await load(ctx.chat); if (state.trusted.some(j => sameJid(j, target))) return ctx.reply('That member is trusted; remove trusted status before flagging.'); state.flags[target] = Math.min(100, Number(state.flags[target] || 0) + 1); const row = await addCase(ctx, state, target, 'moderator_flag', reason); log(state, 'member_flagged', ctx.sender, target, { count: state.flags[target], caseId: row.id }); let autoMuted = false; if (state.automation.autoban && state.flags[target] >= Number(state.automation.flagThreshold || 5)) { const mutes = { ...(await runtime.groupSettings.get(ctx.chat, 'muted_until') || {}) }; mutes[target] = Date.now() + 30 * 60_000; await runtime.groupSettings.set(ctx.chat, 'muted_until', mutes); autoMuted = true; } if (state.automation.autosuspend && riskScore(state, target) >= 80) { const mutes = { ...(await runtime.groupSettings.get(ctx.chat, 'muted_until') || {}) }; mutes[target] = Date.now() + 60 * 60_000; await runtime.groupSettings.set(ctx.chat, 'muted_until', mutes); autoMuted = true; } await save(ctx.chat, state); return ctx.reply(`Flag recorded for ${target}. Flags: ${state.flags[target]}. Risk score: ${riskScore(state, target)}/100. Case: ${row.id}.${autoMuted ? '\nAutomated safeguard applied a temporary virtual mute; no member was removed.' : ''}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('tempban', 'Temporarily remove a member and block rejoining until expiry', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); const durationToken = ctx.args.find(a => DURATION_RE.test(a)); const duration = parseDuration(durationToken); const reason = reasonFrom(ctx, durationToken, 'Temporary group ban').slice(0, 300); if (!target || !duration) return usage(ctx, '@member 10m|2h|7d [reason] (max 30d)'); const { member } = await ensureTarget(ctx.chat, target); const state = await load(ctx.chat); const expiresAt = Date.now() + duration; state.timedBans[target] = { expiresAt, actor: ctx.sender, reason }; log(state, 'temporary_ban', ctx.sender, target, { expiresAt, reason }); await save(ctx.chat, state); await removeMember(ctx.chat, member.id || target); return ctx.reply(`Temporary ban applied to ${target} until ${new Date(expiresAt).toISOString()}. Rejoining will be blocked while this ban is active.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('softban', 'Apply a timed virtual mute without removing the member', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); const durationToken = ctx.args.find(a => DURATION_RE.test(a)); const duration = parseDuration(durationToken || '10m'); if (!target) return usage(ctx, '@member [10m|2h|7d] [reason]'); await ensureTarget(ctx.chat, target); const until = Date.now() + duration; const mutes = { ...(await runtime.groupSettings.get(ctx.chat, 'muted_until') || {}) }; mutes[target] = until; await runtime.groupSettings.set(ctx.chat, 'muted_until', mutes); const state = await load(ctx.chat); log(state, 'softban_virtual_mute', ctx.sender, target, { until }); await save(ctx.chat, state); return ctx.reply(`Virtual mute applied to ${target} until ${new Date(until).toISOString()}. The member remains in the group.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('hardban', 'Permanently block a member from rejoining this group', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const { member } = await ensureTarget(ctx.chat, target); const state = await load(ctx.chat); if (!state.permanentBans.some(j => sameJid(j, target))) state.permanentBans.push(member.id || target); log(state, 'permanent_group_ban', ctx.sender, target); await save(ctx.chat, state); await removeMember(ctx.chat, member.id || target); return ctx.reply(`Permanent group ban recorded for ${target}. Rejoining will be blocked while this bot remains an administrator and online.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('shadowban', 'Silently suppress a member messages in this group', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); await ensureTarget(ctx.chat, target); const state = await load(ctx.chat); const muted = new Set(await runtime.groupSettings.get(ctx.chat, 'muted_users') || []); muted.add(target); await runtime.groupSettings.set(ctx.chat, 'muted_users', [...muted].slice(-500)); log(state, 'shadow_mute_enabled', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Message suppression enabled for ${target}. The bot will delete their messages when it has the required group permissions; this is not invisible to WhatsApp itself.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('globalban', 'Add an account to this paired bot account global deny list', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); const reason = reasonFrom(ctx, null, 'Global moderation restriction'); if (!target) return usage(ctx, '@member [reason]'); await ensureTarget(ctx.chat, target); if (runtime.isOwner?.(target)) throw new Error('The paired account owner cannot be globally banned.'); await addGlobalBan(target, ctx.sender, reason); const state = await load(ctx.chat); log(state, 'account_global_ban', ctx.sender, target, { reason, scope: 'this paired bot account; existing groups are checked on their next message or join event' }); await save(ctx.chat, state); await removeMember(ctx.chat, target); return ctx.reply(`Global restriction recorded for ${target}. The paired bot account will check it on join events and subsequent messages in groups where it is present and has admin permissions.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('unglobalban', 'Remove an account from the paired bot global deny list', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); await removeGlobalBan(target); const state = await load(ctx.chat); log(state, 'account_global_unban', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Global restriction removed for ${target}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('massban', 'Remove and block up to five explicitly mentioned members', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); if (String(ctx.args[0] || '').toLowerCase() !== 'confirm') return usage(ctx, 'confirm @member1 @member2 (maximum 5; confirmation required)'); const targets = [...new Set((ctx.mentioned || []).map(normalizeTarget).filter(Boolean))]; if (!targets.length || targets.length > MAX_MASS_TARGETS) return ctx.reply(`Mention 1–${MAX_MASS_TARGETS} targets after the confirmation word. No action was taken.`); const members = []; for (const target of targets) { const { member } = await ensureTarget(ctx.chat, target); members.push({ target, jid: member.id || target }); } const state = await load(ctx.chat); for (const member of members) if (!state.permanentBans.some(j => sameJid(j, member.target))) state.permanentBans.push(member.jid); log(state, 'mass_ban_requested', ctx.sender, null, { targets: members.map(m => m.target) }); await save(ctx.chat, state); const outcomes = []; for (const member of members) { try { await removeMember(ctx.chat, member.jid); outcomes.push({ jid: member.target, ok: true }); } catch (error) { outcomes.push({ jid: member.target, ok: false, error: safeText(error.message, 120) }); } } const succeeded = outcomes.filter(row => row.ok).length; log(state, 'mass_ban_completed', ctx.sender, null, { outcomes }); await save(ctx.chat, state); return ctx.reply(`Mass-ban processed: ${succeeded}/${members.length} members removed. All selected members remain on the rejoin restriction list; removal failures require an administrator to check bot permissions.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('massunban', 'Clear group bans for up to five explicitly mentioned members', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); if (String(ctx.args[0] || '').toLowerCase() !== 'confirm') return usage(ctx, 'confirm @member1 @member2 (maximum 5)'); const targets = [...new Set((ctx.mentioned || []).map(normalizeTarget).filter(Boolean))]; if (!targets.length || targets.length > MAX_MASS_TARGETS) return ctx.reply(`Mention 1–${MAX_MASS_TARGETS} targets after the confirmation word.`); const state = await load(ctx.chat); state.permanentBans = state.permanentBans.filter(j => !targets.some(t => sameJid(j, t))); state.blacklist = state.blacklist.filter(j => !targets.some(t => sameJid(j, t))); for (const target of targets) delete state.timedBans[target]; log(state, 'mass_unban', ctx.sender, null, { targets }); await save(ctx.chat, state); return ctx.reply(`Cleared group restrictions for ${targets.length} mentioned members. They may request to rejoin; group approval settings still apply.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('blacklist', 'Add a member to this group local blacklist', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const { member } = await ensureTarget(ctx.chat, target); const state = await load(ctx.chat); if (!state.blacklist.some(j => sameJid(j, target))) state.blacklist.push(member.id || target); log(state, 'group_blacklist_add', ctx.sender, target); await save(ctx.chat, state); await removeMember(ctx.chat, member.id || target); return ctx.reply(`Added ${target} to this group's blacklist and removed them. Rejoining will be blocked while the bot is online with admin rights.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('unblacklist', 'Remove a member from this group local blacklist', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const state = await load(ctx.chat); state.blacklist = state.blacklist.filter(j => !sameJid(j, target)); log(state, 'group_blacklist_remove', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Removed ${target} from this group's blacklist.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('threatlevel', 'View or set a member threat level', async ctx => {
    try { ensureGroup(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member [low|medium|high|critical]'); const value = String(ctx.args.at(-1) || '').toLowerCase(); const state = await load(ctx.chat); if (!['low','medium','high','critical'].includes(value)) return privateReply(ctx, `Threat level for ${target}: ${state.threatLevels[target] || 'unrated'}`); await requireGroupAdminAndBot(ctx); await ensureTarget(ctx.chat, target, true); state.threatLevels[target] = value; log(state, 'threat_level_set', ctx.sender, target, { value }); await save(ctx.chat, state); return ctx.reply(`Threat level set to ${value} for ${target}. This is a moderator assessment, not an automated identity finding.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('riskscore', 'Calculate a transparent group moderation risk score', async ctx => {
    try { ensureGroup(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const state = await load(ctx.chat); const score = riskScore(state, target); const openCases = state.cases.filter(c => c.target && sameJid(c.target, target) && c.status !== 'closed').length; return privateReply(ctx, `MODERATION RISK SUMMARY\nMember: ${target}\nScore: ${score}/100\nFlags: ${Number(state.flags[target] || 0)}\nOpen cases: ${openCases}\nWatchlisted: ${state.watchlist.some(r => sameJid(r.jid, target)) ? 'Yes' : 'No'}\nThreat assessment: ${state.threatLevels[target] || 'Unrated'}\nTrusted: ${state.trusted.some(j => sameJid(j, target)) ? 'Yes' : 'No'}\nThis score is a transparent internal triage aid, not a prediction or proof of wrongdoing.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('trusted', 'Mark a member as trusted in this group', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); await ensureTarget(ctx.chat, target, true); const state = await load(ctx.chat); if (!state.trusted.some(j => sameJid(j, target))) state.trusted.push(target); state.flags[target] = 0; state.watchlist = state.watchlist.filter(r => !sameJid(r.jid, target)); log(state, 'member_trusted', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Marked ${target} as trusted for this group. This clears flags/watchlist entries but does not override a group administrator's independent controls.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('untrusted', 'Remove trusted status from a member', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const state = await load(ctx.chat); state.trusted = state.trusted.filter(j => !sameJid(j, target)); log(state, 'member_untrusted', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Trusted status removed for ${target}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { vipOnly: true, hiddenFromMenus: true, groupOnly: true });

  for (const [name, key, label] of [['autosuspend','autosuspend','automatic risk-based temporary virtual mute'], ['autoban','autoban','automatic flag-threshold temporary virtual mute']]) {
    register(name, `Enable or disable ${label}`, async ctx => {
      try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const value = String(ctx.args[0] || 'status').toLowerCase(); const state = await load(ctx.chat); if (value === 'status') return ctx.reply(`${name}: ${state.automation[key] ? 'ON' : 'OFF'}${key === 'autoban' ? `\nFlag threshold: ${state.automation.flagThreshold}` : '\nRisk threshold: 80/100'}\nAutomations apply virtual mutes only; they do not automatically remove members.`); if (!['on','off'].includes(value)) return usage(ctx, 'on|off'); state.automation[key] = value === 'on'; if (key === 'autoban' && Number(ctx.args[1]) >= 2 && Number(ctx.args[1]) <= 20) state.automation.flagThreshold = Number(ctx.args[1]); log(state, `${key}_${value}`, ctx.sender); await save(ctx.chat, state); return ctx.reply(`${name} ${value.toUpperCase()}. Automated action is limited to temporary virtual muting.`); }
      catch (error) { return safeReplyError(ctx, error); }
    }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });
  }

  register('enforce', 'Apply a reviewed action to a moderation case', async ctx => {
    try {
      ensureGroup(ctx); await requireGroupAdminAndBot(ctx);
      const rowId = ctx.args[0]; const action = String(ctx.args[1] || '').toLowerCase();
      if (!rowId || !['warn','mute','remove','tempban','close'].includes(action)) return usage(ctx, 'SC-XXXXXX warn|mute|remove|tempban|close [duration]');
      const state = await load(ctx.chat); const row = getCase(state, rowId); if (!row) return ctx.reply('Case not found in this group.');
      if (action === 'close') { row.status = 'closed'; row.updatedAt = new Date().toISOString(); row.actions.push({ action, actor: ctx.sender, at: new Date().toISOString() }); log(state, 'case_closed', ctx.sender, row.target, { caseId: row.id }); await save(ctx.chat, state); return ctx.reply(`Case ${row.id} closed.`); }
      if (!row.target) return ctx.reply('This case has no target member.');
      await ensureTarget(ctx.chat, row.target);
      if (action === 'warn') { const warnings = { ...(await runtime.groupSettings.get(ctx.chat, 'warnings') || {}) }; warnings[row.target] = Number(warnings[row.target] || 0) + 1; await runtime.groupSettings.set(ctx.chat, 'warnings', warnings); }
      if (action === 'mute') { const mutes = { ...(await runtime.groupSettings.get(ctx.chat, 'muted_until') || {}) }; mutes[row.target] = Date.now() + 10 * 60_000; await runtime.groupSettings.set(ctx.chat, 'muted_until', mutes); }
      if (action === 'remove') await removeMember(ctx.chat, row.target);
      if (action === 'tempban') { const duration = parseDuration(ctx.args[2] || '1h'); if (!duration) return usage(ctx, 'SC-XXXXXX tempban 1h'); state.timedBans[row.target] = { expiresAt: Date.now() + duration, actor: ctx.sender, reason: `Case ${row.id}` }; await removeMember(ctx.chat, row.target); }
      row.actions.push({ action, actor: ctx.sender, at: new Date().toISOString() }); row.status = 'actioned'; row.updatedAt = new Date().toISOString(); log(state, `case_${action}`, ctx.sender, row.target, { caseId: row.id }); await save(ctx.chat, state); return ctx.reply(`Action '${action}' recorded for case ${row.id}.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('amnesty', 'Clear restrictions and restore standing for one group member', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const target = targetFrom(ctx); if (!target) return usage(ctx, '@member'); const state = await load(ctx.chat); state.permanentBans = state.permanentBans.filter(j => !sameJid(j, target)); state.blacklist = state.blacklist.filter(j => !sameJid(j, target)); delete state.timedBans[target]; delete state.softMutes[target]; delete state.threatLevels[target]; delete state.flags[target]; state.watchlist = state.watchlist.filter(r => !sameJid(r.jid, target)); state.trusted = state.trusted.filter(j => !sameJid(j, target)); const muted = (await runtime.groupSettings.get(ctx.chat, 'muted_users') || []).filter(j => !sameJid(j, target)); await runtime.groupSettings.set(ctx.chat, 'muted_users', muted); const timedMutes = { ...(await runtime.groupSettings.get(ctx.chat, 'muted_until') || {}) }; delete timedMutes[target]; await runtime.groupSettings.set(ctx.chat, 'muted_until', timedMutes); log(state, 'member_amnesty', ctx.sender, target); await save(ctx.chat, state); return ctx.reply(`Group restrictions, flags, watchlist entry and virtual mutes cleared for ${target}. This does not add them back to the group.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  register('exportcase', 'Export one or all group moderation cases as JSON', async ctx => {
    try { ensureGroup(ctx); await requireGroupAdminAndBot(ctx); const state = await load(ctx.chat); const id = ctx.args[0]; const rows = id && id.toLowerCase() !== 'all' ? state.cases.filter(c => c.id.toLowerCase() === id.toLowerCase()) : state.cases; if (!rows.length) return ctx.reply('No matching moderation cases to export.'); const payload = { exportedAt: new Date().toISOString(), group: ctx.chat, cases: rows }; const buffer = Buffer.from(JSON.stringify(payload, null, 2)); await sock.sendMessage(ctx.sender, { document: buffer, mimetype: 'application/json', fileName: `thanxiee-cases-${Date.now()}.json`, caption: `Exported ${rows.length} moderation case(s). Treat this file as confidential.` }); log(state, 'case_export', ctx.sender, null, { count: rows.length }); await save(ctx.chat, state); return ctx.reply('The moderation case export has been sent to your private chat.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { ownerOnly: true, hiddenFromMenus: true, groupOnly: true });

  return {
    isRestricted(groupState, target) {
      const state = cleanState(groupState);
      const candidates = Array.isArray(target) ? target : [target];
      const matches = jid => candidates.some(candidate => sameJid(jid, candidate));
      const timed = Object.entries(state.timedBans).find(([jid]) => matches(jid))?.[1];
      return state.permanentBans.some(matches) || state.blacklist.some(matches) || Boolean(timed && Number(timed.expiresAt) > Date.now());
    },
    isGlobalBanned,
    async enforceJoin(group, participants) {
      const state = await load(group);
      const restricted = (participants || []).filter(target => isGlobalBanned(target) || this.isRestricted(state, target));
      if (!restricted.length) return [];
      const meta = await sock.groupMetadata(group);
      const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
      const bot = meta.participants.find(p => botIds.some(id => sameJid(p.id || p.lid || p.phoneNumber, id)));
      if (!(bot?.admin || bot?.isAdmin)) return [];
      await sock.groupParticipantsUpdate(group, restricted, 'remove');
      return restricted;
    },
    async enforceMessage(group, msg) {
      const targets = [msg.key?.participantAlt, msg.key?.participant].filter(Boolean);
      if (!targets.length) return false;
      const target = targets[0];
      if (isGlobalBanned(targets)) {
        const bannedTarget = targets.find(candidate => isGlobalBanned(candidate)) || target;
        const meta = await sock.groupMetadata(group);
        const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
        const bot = meta.participants.find(p => [p.id,p.lid,p.phoneNumber].some(id => botIds.some(b => sameJid(id,b))));
        if (bot?.admin || bot?.isAdmin) {
          await sock.groupParticipantsUpdate(group, [bannedTarget], 'remove');
          return true;
        }
        return false;
      }
      const state = await load(group);
      if (this.isRestricted(state, targets)) {
        const restrictedTarget = targets.find(candidate => this.isRestricted(state, candidate)) || target;
        const meta = await sock.groupMetadata(group);
        const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
        const bot = meta.participants.find(p => [p.id,p.lid,p.phoneNumber].some(id => botIds.some(b => sameJid(id,b))));
        if (bot?.admin || bot?.isAdmin) {
          await sock.groupParticipantsUpdate(group, [restrictedTarget], 'remove');
          return true;
        }
        return false;
      }
      return false;
    }
  };
}

module.exports = { installShadowEnforcement, cleanState, parseDuration, normalizeTarget, riskScore: (state, target) => {
  const s = cleanState(state);
  if (s.trusted.some(j => sameJid(j, target))) return 0;
  const flags = Number(s.flags[target] || 0);
  const openCases = s.cases.filter(c => c.target && sameJid(c.target, target) && c.status !== 'closed').length;
  const watched = s.watchlist.some(row => sameJid(row.jid, target));
  const threat = ({ low: 5, medium: 15, high: 30, critical: 45 })[s.threatLevels[target]] || 0;
  return Math.min(100, flags * 8 + openCases * 12 + (watched ? 15 : 0) + threat);
} };
