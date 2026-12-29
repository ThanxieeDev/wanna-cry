'use strict';

const crypto = require('node:crypto');
const { webhookLeak } = require('./advanced-media-security');

function sameJid(a, b) { return Boolean(a && b && String(a).split('@')[0].split(':')[0] === String(b).split('@')[0].split(':')[0]); }
function unwrapMessage(message = {}) {
  let current = message;
  for (let i = 0; i < 5; i++) {
    const nested = current.ephemeralMessage?.message || current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message || current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message;
    if (!nested) break;
    current = nested;
  }
  return current;
}
function messageText(message = {}) {
  const content = unwrapMessage(message);
  return content.conversation || content.extendedTextMessage?.text ||
    content.imageMessage?.caption || content.videoMessage?.caption ||
    content.documentMessage?.caption || content.buttonsResponseMessage?.selectedDisplayText || '';
}
function candidateJids(msg) {
  return [...new Set([msg.key?.participantAlt, msg.key?.participant].filter(Boolean))];
}
function urlsIn(text) {
  return String(text || '').match(/https?:\/\/[^\s<>]+/gi) || [];
}
function createGroupModeration({ sock, runtime }) {
  const cache = new Map();
  const flood = new Map();
  const repeats = new Map();
  const cacheTtlMs = 4000;

  async function settings(groupJid, force = false) {
    if (!runtime.groupSettings) return {};
    const cached = cache.get(groupJid);
    if (!force && cached && Date.now() - cached.at < cacheTtlMs) return cached.value;
    const value = await runtime.groupSettings.getAll(groupJid);
    cache.set(groupJid, { at: Date.now(), value });
    return value;
  }
  async function set(groupJid, key, value) {
    if (!runtime.groupSettings) throw new Error('Persistent group settings are not configured.');
    await runtime.groupSettings.set(groupJid, key, value);
    cache.delete(groupJid);
  }
  async function getGroupActors(groupJid, msg) {
    const meta = await sock.groupMetadata(groupJid);
    const senderIds = candidateJids(msg);
    const sender = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => senderIds.some(candidate => sameJid(id, candidate))));
    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
    const bot = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => botIds.some(candidate => sameJid(id, candidate))));
    return { meta, sender, bot, senderIsAdmin: Boolean(sender?.admin || sender?.isAdmin), botIsAdmin: Boolean(bot?.admin || bot?.isAdmin) };
  }
  async function deleteMessage(groupJid, msg, botIsAdmin) {
    if (!botIsAdmin) return false;
    await sock.sendMessage(groupJid, { delete: msg.key });
    return true;
  }
  async function addMuted(groupJid, settingsNow, senderIds) {
    const existing = Array.isArray(settingsNow.muted_users) ? settingsNow.muted_users : [];
    const updated = [...new Set([...existing, ...senderIds])].slice(-500);
    await set(groupJid, 'muted_users', updated);
  }
  async function handle(msg, text) {
    const groupJid = msg.key?.remoteJid;
    if (!groupJid?.endsWith('@g.us') || msg.key?.fromMe || !msg.message) return false;
    const senderIds = candidateJids(msg);
    if (!senderIds.length) return false;
    const policy = await settings(groupJid);
    const mutedUsers = Array.isArray(policy.muted_users) ? policy.muted_users : [];
    const timedMutes = { ...(policy.muted_until || {}) };
    if (!Object.keys(policy).length) return false;

    const { senderIsAdmin, botIsAdmin } = await getGroupActors(groupJid, msg);
    const content = unwrapMessage(msg.message);
    if (senderIsAdmin || senderIds.some(id => runtime.isOwner?.(id))) return false;
    const webhookPolicy = policy.antiwebhook;
    if (webhookPolicy?.enabled && webhookLeak(text)) {
      const action = webhookPolicy.action || 'delete';
      if (action === 'mute') await addMuted(groupJid, policy, senderIds);
      const removed = action === 'warn' ? false : await deleteMessage(groupJid, msg, botIsAdmin);
      if (!removed || action === 'mute') await sock.sendMessage(groupJid, { text: action === 'mute' ? 'An exposed webhook/token pattern was detected. The message was removed where possible and the sender was virtually muted. Rotate the exposed secret immediately.' : 'An exposed webhook/token pattern was detected. Do not share API tokens or webhook secrets. Rotate any exposed secret immediately.' });
      return true;
    }
    if (policy.antifake?.enabled && /(admin|owner|moderator|support|official|thanxiee|thanxie dev)/i.test(String(msg.pushName||''))) {
      const action=policy.antifake.action||'warn';
      if(action==='kick'&&botIsAdmin) await sock.groupParticipantsUpdate(groupJid,[senderIds[0]],'remove');
      else if(action==='delete'&&botIsAdmin) await deleteMessage(groupJid,msg,true);
      await sock.sendMessage(groupJid,{text:`Possible impersonation name detected for @${senderIds[0].split('@')[0]}. This is a heuristic alert; verify the account manually.`,mentions:[senderIds[0]]});
      return true;
    }
    if (policy.antirepeatedmedia?.enabled && (content.imageMessage||content.videoMessage||content.audioMessage||content.documentMessage||content.stickerMessage)) {
      const hash=await runtime.hashMedia?.(msg);
      if(hash){runtime.recentMediaHashes ||= new Map();const now=Date.now();for(const [key,value] of runtime.recentMediaHashes)if(now-value.at>5*60_000)runtime.recentMediaHashes.delete(key);const cacheKey=`${groupJid}:${hash}`;const existing=runtime.recentMediaHashes.get(cacheKey);if(existing){await deleteMessage(groupJid,msg,botIsAdmin);await sock.sendMessage(groupJid,{text:'Repeated media detected. Please avoid reposting the same file.'});return true;}runtime.recentMediaHashes.set(cacheKey,{at:now,sender:senderIds[0]});while(runtime.recentMediaHashes.size>500)runtime.recentMediaHashes.delete(runtime.recentMediaHashes.keys().next().value);}
    }
    if ((policy.antiporn?.enabled || policy.antinsfw?.enabled) && (content.imageMessage || content.stickerMessage)) {
      const inspection = await runtime.inspectImage?.(msg);
      if (inspection?.available && inspection.explicit) {
        await deleteMessage(groupJid, msg, botIsAdmin);
        if (botIsAdmin) await sock.groupParticipantsUpdate(groupJid, [senderIds[0]], 'remove');
        else await sock.sendMessage(groupJid, { text: 'Explicit sexual content detected. An administrator must remove the sender because the bot lacks admin permissions.' });
        return true;
      }
    }
    const nowForMute = Date.now();
    let expiredMutes = false;
    for (const [jid, until] of Object.entries(timedMutes)) if (Number(until) <= nowForMute) { delete timedMutes[jid]; expiredMutes = true; }
    if (expiredMutes) await set(groupJid, 'muted_until', timedMutes);
    const isMuted = senderIds.some(id => mutedUsers.includes(id) || Number(timedMutes[id] || 0) > nowForMute);
    if (isMuted) {
      const muteAction = policy.mute_action || 'delete';
      if (muteAction === 'kick' && botIsAdmin) await sock.groupParticipantsUpdate(groupJid, [senderIds[0]], 'remove');
      else if (muteAction !== 'warn' && botIsAdmin) await deleteMessage(groupJid, msg, true);
      else if (muteAction === 'warn') await sock.sendMessage(groupJid, { text: 'This member is muted. Please respect the group rules.' });
      return true;
    }

    const linkPolicy = policy.antilink;
    if (linkPolicy?.enabled) {
      const allow = new Set((linkPolicy.allowDomains || []).map(v => String(v).toLowerCase()));
      const urls = urlsIn(text);
      const blockedDomains = new Set((linkPolicy.blockedDomains || []).map(v => String(v).toLowerCase()));
      const blocked = urls.filter(value => {
        try {
          const host = new URL(value).hostname.toLowerCase();
          const explicitlyBlocked = blockedDomains.has(host) || [...blockedDomains].some(domain => host.endsWith(`.${domain}`));
          const allowed = allow.has(host) || [...allow].some(domain => host.endsWith(`.${domain}`));
          return explicitlyBlocked || !allowed;
        } catch { return true; }
      });
      if (blocked.length) {
        const action = linkPolicy.action || 'delete';
        const removed = action === 'warn' ? false : await deleteMessage(groupJid, msg, botIsAdmin);
        if (action === 'mute') await addMuted(groupJid, policy, senderIds);
        if (action === 'kick' && botIsAdmin) await sock.groupParticipantsUpdate(groupJid, [senderIds[0]], 'remove');
        const history = Array.isArray(policy.link_history) ? policy.link_history : [];
        await set(groupJid, 'link_history', [...history, { sender: senderIds[0], url: blocked[0], action, at: new Date().toISOString() }].slice(-50));
        const notice = action === 'mute'
          ? 'Links are disabled in this group. You have been virtually muted until an admin unmutes you.'
          : action === 'kick' ? 'Links are disabled in this group. The sender was removed.'
          : 'Links are disabled in this group.';
        if (!removed || action === 'mute') await sock.sendMessage(groupJid, { text: notice });
        return true;
      }
    }

    const messageKinds = [
      ['antisticker', Boolean(content.stickerMessage), 'Stickers are disabled in this group.'],
      ['antivideo', Boolean(content.videoMessage), 'Videos are disabled in this group.'],
      ['antiphoto', Boolean(content.imageMessage), 'Photos are disabled in this group.'],
      ['antiaudio', Boolean(content.audioMessage), 'Audio messages are disabled in this group.'],
      ['antidocument', Boolean(content.documentMessage), 'Documents are disabled in this group.'],
      ['antifile', Boolean(content.documentMessage || content.audioMessage), 'Files are disabled in this group.'],
      ['antimedia', Boolean(content.imageMessage || content.videoMessage || content.audioMessage || content.documentMessage || content.stickerMessage), 'Media is disabled in this group.']
    ];
    for (const [key, matched, notice] of messageKinds) {
      if (!policy[key]?.enabled || !matched) continue;
      const action = policy[key].action || 'delete';
      if (action === 'mute') await addMuted(groupJid, policy, senderIds);
      const removed = action === 'warn' ? false : await deleteMessage(groupJid, msg, botIsAdmin);
      if (!removed || action === 'mute') await sock.sendMessage(groupJid, { text: action === 'mute' ? `${notice} You have been virtually muted.` : notice });
      return true;
    }
    const contextInfo = content.extendedTextMessage?.contextInfo || content.imageMessage?.contextInfo || content.videoMessage?.contextInfo || content.documentMessage?.contextInfo || content.audioMessage?.contextInfo || {};
    const isForwarded = Boolean(contextInfo.isForwarded || Number(contextInfo.forwardingScore) > 0);
    const isViewOnce = Boolean(msg.message.viewOnceMessage || msg.message.viewOnceMessageV2 || msg.message.viewOnceMessageV2Extension);
    for (const [key, matched, notice] of [
      ['antiforward', isForwarded, 'Forwarded messages are disabled in this group.'],
      ['antiviewonce', isViewOnce, 'View-once messages are disabled in this group.']
    ]) {
      if (!policy[key]?.enabled || !matched) continue;
      const removed = await deleteMessage(groupJid, msg, botIsAdmin);
      if (!removed) await sock.sendMessage(groupJid, { text: notice });
      return true;
    }
    if (policy.antibadword?.enabled && text) {
      const lower = String(text).toLowerCase();
      const match = (policy.antibadword.words || []).find(word => word && lower.includes(String(word).toLowerCase()));
      if (match) {
        const action = policy.antibadword.action || 'delete';
        if (action === 'mute') await addMuted(groupJid, policy, senderIds);
        const removed = action === 'warn' ? false : await deleteMessage(groupJid, msg, botIsAdmin);
        if (!removed || action === 'mute') await sock.sendMessage(groupJid, { text: action === 'mute' ? 'Blocked language detected. You have been virtually muted.' : 'Please follow the group language rules.' });
        return true;
      }
    }
    if (text) {
      const advancedMatch = [
        ['antiobfuscation', /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/u],
        ['antiinvisible', /[\u200B-\u200F\u2060\uFEFF]/u],
        ['antipayload', /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u]
      ].find(([name, pattern]) => policy[name]?.enabled && (pattern.test(text) || name === 'antipayload' && text.length > 3500));
      const forwardedWithLink = policy.antispread?.enabled && isForwarded && urlsIn(text).length > 0;
      if (advancedMatch || forwardedWithLink) {
        const removed = await deleteMessage(groupJid, msg, botIsAdmin);
        if (!removed) await sock.sendMessage(groupJid, { text: 'A suspicious or obfuscated message was detected. Please avoid hidden characters and malicious payloads.' });
        return true;
      }
    }
    if (policy.antiscam?.enabled && text && /(send (?:your )?password|verify your account|free gift card|crypto doubling|seed phrase|wallet connect|urgent payment|claim your prize)/i.test(text)) {
      const action = policy.antiscam.action || 'warn';
      if (action === 'mute') await addMuted(groupJid, policy, senderIds);
      const removed = action === 'warn' ? false : await deleteMessage(groupJid, msg, botIsAdmin);
      if (action === 'kick' && botIsAdmin) await sock.groupParticipantsUpdate(groupJid, [senderIds[0]], 'remove');
      if (!removed || action === 'mute') await sock.sendMessage(groupJid, { text: 'Potential scam wording detected. Do not share passwords, verification codes or wallet seed phrases.' });
      return true;
    }
    if (policy.antitag?.enabled) {
      const mentions = content.extendedTextMessage?.contextInfo?.mentionedJid || [];
      const limit = Math.max(2, Math.min(Number(policy.antitag.limit) || 5, 20));
      if (mentions.length > limit) {
        if (policy.antitag.action === 'mute') await addMuted(groupJid, policy, senderIds);
        const removed = await deleteMessage(groupJid, msg, botIsAdmin);
        if (!removed || policy.antitag.action === 'mute') await sock.sendMessage(groupJid, { text: `Mass mentions are limited to ${limit} per message.${policy.antitag.action === 'mute' ? ' You have been virtually muted.' : ''}` });
        return true;
      }
    }

    const now = Date.now();
    if (policy.antiflood?.enabled || policy.antispam?.enabled) {
      const key = `${groupJid}:${senderIds[0]}`;
      const recent = (flood.get(key) || []).filter(ts => now - ts < 8000);
      recent.push(now); flood.set(key, recent);
      if (flood.size > 5000) for (const [storedKey, timestamps] of flood) if (!timestamps.length || now - timestamps[timestamps.length - 1] > 60_000) flood.delete(storedKey);
      const limit = policy.antispam?.enabled ? 4 : Math.max(3, Math.min(Number(policy.antiflood.limit) || 6, 20));
      if (recent.length > limit) {
        await deleteMessage(groupJid, msg, botIsAdmin);
        if (policy.antiflood?.action === 'mute' || policy.antispam?.action === 'mute') await addMuted(groupJid, policy, senderIds);
        await sock.sendMessage(groupJid, { text: 'Please slow down. Flood protection is active.' });
        return true;
      }
    }
    if (policy.antispam?.enabled && text) {
      const key = `${groupJid}:${senderIds[0]}`;
      const hash = crypto.createHash('sha256').update(String(text).toLowerCase().trim()).digest('hex');
      const recent = (repeats.get(key) || []).filter(item => now - item.at < 15_000);
      recent.push({ hash, at: now }); repeats.set(key, recent);
      if (repeats.size > 5000) for (const [storedKey, items] of repeats) if (!items.length || now - items[items.length - 1].at > 60_000) repeats.delete(storedKey);
      if (recent.filter(item => item.hash === hash).length >= 3) {
        await deleteMessage(groupJid, msg, botIsAdmin);
        await sock.sendMessage(groupJid, { text: 'Repeated-message protection is active.' });
        return true;
      }
    }
    if (policy.autotranslate?.enabled && text && runtime.aiTranslateText) {
      try { const translated=await runtime.aiTranslateText(text,policy.autotranslate.language||'en'); if(translated && translated.toLowerCase()!==text.toLowerCase()) await sock.sendMessage(groupJid,{text:`🌐 Translation (${policy.autotranslate.language||'en'}):\n${translated}`}); }
      catch(error){ runtime.logger.warn({err:error,groupJid},'Automatic translation failed'); }
    }
    if (policy.autoreact?.enabled) {
      const config = policy.autoreact;
      const mode = config.mode || config.target || 'all';
      const isLink = urlsIn(text).length > 0;
      const shouldReactMode = mode === 'all' || (mode === 'commands' && String(text).startsWith(runtime.prefix)) || (mode === 'links' && isLink);
      const filter = config.filter || 'all';
      const hasMedia = Boolean(content.imageMessage || content.videoMessage || content.audioMessage || content.documentMessage || content.stickerMessage);
      const shouldReactFilter = filter === 'all' || (filter === 'text' && !hasMedia) || (filter === 'media' && hasMedia) || (filter === 'links' && isLink) || (filter === 'commands' && String(text).startsWith(runtime.prefix));
      const shouldReact = shouldReactMode && shouldReactFilter;
      const delayMs = Math.max(0, Math.min(Number(config.delayMs) || 0, 60_000));
      const limit = Math.max(1, Math.min(Number(config.limitPerMinute) || 30, 60));
      runtime.reactLast ||= new Map(); runtime.reactWindows ||= new Map(); runtime.reactCounts ||= new Map();
      const recentReactions = (runtime.reactWindows.get(groupJid) || []).filter(ts => now - ts < 60_000);
      if (shouldReact && now - (runtime.reactLast.get(groupJid) || 0) >= delayMs && recentReactions.length < limit) {
        const emojis = Array.isArray(config.emojis) && config.emojis.length ? config.emojis : [config.emoji || '💚'];
        const emoji = emojis[crypto.randomInt(emojis.length)];
        await sock.sendMessage(groupJid, { react: { text: emoji, key: msg.key } });
        recentReactions.push(now); runtime.reactWindows.set(groupJid, recentReactions); runtime.reactLast.set(groupJid, now);
        runtime.reactCounts.set(groupJid, (runtime.reactCounts.get(groupJid) || 0) + 1);
      }
    }
    return false;
  }
  return { settings, set, handle };
}

module.exports = { createGroupModeration, messageText };
