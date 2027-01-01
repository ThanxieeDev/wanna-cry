'use strict';

const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { sections: catalogueSections, uniqueCommands } = require('./catalogue');
const identity = require('../config/owner');
const { createVipStore, normalizeNumber } = require('../storage/vip-security');
const { createGroupModeration, messageText } = require('./group-moderation');
const { installMediaCommands, unwrap: unwrapMediaMessage } = require('./media-tools');
const { installShadowEnforcement } = require('./shadow-enforcement');
const { installAdvancedMediaSecurity } = require('./advanced-media-security');
const { requestAIResponse, isAIConfigured, getAIConfig } = require('../ai-provider');

async function getBrandImage() {
  // Owner-provided local avatar is the default; explicit dashboard/env images override it.
  const remote = process.env.BOT_AVATAR_URL || process.env.BOT_MENU_IMAGE_URL;
  if (remote) return { url: remote };
  try {
    const localPath = path.join(__dirname, '../../assets/bot-avatar.png');
    return await fs.readFile(localPath);
  } catch {
    return null;
  }
}

function sameJid(a, b) { return Boolean(a && b && String(a).split('@')[0].split(':')[0] === String(b).split('@')[0].split(':')[0]); }
function fmtDuration(ms) {
  const sec = Math.floor(ms / 1000);
  const days = Math.floor(sec / 86400), hours = Math.floor(sec % 86400 / 3600);
  const mins = Math.floor(sec % 3600 / 60), secs = sec % 60;
  return [days && `${days}d`, hours && `${hours}h`, mins && `${mins}m`, `${secs}s`].filter(Boolean).join(' ');
}
function todayParts() {
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Harare', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Harare', weekday: 'long' }).format(now);
  return { date, day };
}
function menuLine(prefix, name) {
  return `┃𖤍│➣ ${prefix}${name}`;
}
function menuSection(title, names, prefix, commands = null) {
  const visible = [...new Set(names)].filter(name => name && !hiddenCommandNames.has(name));
  if (!visible.length) return '';
  const lines = visible.map(name => `${menuLine(prefix, name)}${commands && !commands.get(name)?.implemented ? ' 〔PENDING〕' : ''}`);
  return `\n┃𖤍│➣ ${title}\n┠────────────────\n${lines.join('\n')}`;
}
function categoryMenu(prefix, predicate, heading, commands = null) {
  const entries = Object.entries(catalogueSections)
    .filter(([title]) => predicate(title))
    .map(([title, names]) => menuSection(title, names.split(/\s+/), prefix, commands))
    .filter(Boolean);
  if (!entries.length) return `╭┈〔 ${heading} 〕\n┃𖤍│➣ No commands are registered in this category.\n╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩`;
  return `╭┈〔 ${heading} 〕\n> ┆𖤍╭────↯${entries.join('')}\n> ┆𖤍╰────↯\n╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩\n\nType ${prefix}menu to return to the main menu.`;
}
function menu(prefix, commands, mode) {
  const { date, day } = todayParts();
  const main = catalogueSections['MAIN COMMANDS'].split(/\s+/).filter(Boolean);
  const officialChannel = process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V';
  const dashboardUrl = process.env.DASHBOARD_URL || 'https://thanxie-dev.vercel.app';
  return `╭┈〔 𝙸𝙽𝙵𝙾 𝙱𝙾𝚃 〕\n> ┆𖤍╭────↯\n> ┃𖤍│➣ 𝙱𝙾𝚃: ${identity.botName}\n> ┃𖤍│➣ 𝙾𝚆𝙽𝙴𝚁: ${identity.ownerName}\n> ┃𖤍│➣ 𝚅𝙴𝚁𝚂𝙸𝙾𝙽: ${require('../../package.json').version}\n> ┃𖤍│➣ 𝙲𝙾𝙼𝙼𝙰𝙽𝙳𝚂: ${uniqueCommands.length}\n> ┃𖤍│➣ 𝙿𝚁𝙴𝙵𝙸𝚇: ${prefix}\n> ┃𖤍│➣ 𝚃𝙾𝙳𝙰𝚈: ${day}\n> ┃𖤍│➣ 𝙳𝙰𝚃𝙴: ${date}\n> ┃𖤍│➣ ᴜᴘᴛɪᴍᴇ: ${fmtDuration(process.uptime() * 1000)}\n> ┃𖤍│➣ 𝚁𝚄𝙽𝚃𝙸𝙼𝙴: ${process.version}\n> ┃𖤍│➣ 𝙼𝙾𝙳𝙴: 🌍 ${mode === 'private' ? 'Private' : 'Public'}\n> ┆𖤍╰────↯\n> ╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩\n\n${menuSection('MAIN COMMANDS', main, prefix, commands)}\n\n┃𖤍│➣ MENU CATEGORIES\n┠────────────────\n${menuChoices(prefix)}\n\nType ${prefix}all-menu for the complete command list.\n\n🌐 DASHBOARD\n${dashboardUrl}\n\n📢 OFFICIAL CHANNEL\n${officialChannel}`;
}
function menuChoices(prefix) {
  return [
    ['group-menu','Group'], ['mute-menu','Mute'], ['antilink-menu','Anti-Link'], ['security-menu','Anti-Security'],
    ['reaction-menu','Reactions'], ['diagnostic-menu','Diagnostics'], ['ai-menu','AI Assistant'],
    ['download-menu','Downloads'], ['media-menu','Media'], ['sticker-menu','Stickers'],
    ['fun-menu','Fun'], ['games-menu','Games'], ['search-menu','Search'], ['utility-menu','Utilities'],
    ['settings-menu','Bot Settings'], ['admin-menu','Admin'], ['owner-menu','Owner/Public'],
    ['privacy-menu','Privacy'], ['automation-menu','Automation'], ['status-menu','Status'],
    ['contact-menu','Contacts'], ['text-menu','Text Tools'], ['chat-menu','Chat'], ['staff-menu','Staff']
  ].map(([cmd, label]) => `┃𖤍│➣ ${prefix}${cmd} — ${label}`).join('\n');
}
const hiddenCommandNames = new Set([
  'vip-menu','shadow-menu','vip-dashboard','vip-session','vip-create','vip-revoke',
  'vip-revoke-code','vip-lock','vip-status','vip-access','vip-members',
  'report','reports','investigate','casefile','modcase','watchlist','flaguser',
  'tempban','softban','hardban','shadowban','globalban','unglobalban','massban',
  'massunban','blacklist','unblacklist','threatlevel','riskscore','trusted',
  'untrusted','autosuspend','autoban','enforce','amnesty','exportcase'
]);
function allMenu(prefix, commands) {
  const visibleSections = Object.entries(catalogueSections).map(([title, names]) => [
    title,
    names.split(/\s+/).filter(name => name && !hiddenCommandNames.has(name) && commands.has(name) && !commands.get(name).hiddenFromMenus)
  ]).filter(([, names]) => names.length);
  const listed = new Set(visibleSections.flatMap(([, names]) => names));
  const publicItems = [...listed].map(name => commands.get(name)).filter(Boolean);
  const implemented = publicItems.filter(item => item.implemented).length;
  const pending = publicItems.length - implemented;
  const sections = visibleSections.map(([title, names]) => menuSection(title, names, prefix, commands)).join('');
  const officialChannel = process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029Vb8SK8I1HspwdgQJlF1V';
  return `╭┈〔 𝙰𝙻𝙻 𝙲𝙾𝙼𝙼𝙰𝙽𝙳𝚂 〕\n> ┆𖤍╭────↯\n> ┃𖤍│➣ 𝙱𝙾𝚃: ${identity.botName}\n> ┃𖤍│➣ 𝙿𝚁𝙴𝙵𝙸𝚇: ${prefix}\n> ┃𖤍│➣ 𝙿𝚄𝙱𝙻𝙸𝙲 𝙲𝙰𝚃𝙰𝙻𝙾𝙶𝚄𝙴: ${uniqueCommands.length}\n> ┃𖤍│➣ 𝙿𝚄𝙱𝙻𝙸𝙲 𝙸𝙼𝙿𝙻𝙴𝙼𝙴𝙽𝚃𝙴𝙳: ${implemented}\n> ┃𖤍│➣ 𝙿𝚄𝙱𝙻𝙸𝙲 𝙿𝙴𝙽𝙳𝙸𝙽𝙶: ${pending}\n> ┃𖤍│➣ 𝙸𝙽𝚃𝙴𝚁𝙽𝙰𝙻 / 𝙿𝚁𝙸𝚅𝙰𝚃𝙴 𝙷𝙰𝙽𝙳𝙻𝙴𝚁𝚂: ${commands.size - publicItems.length}\n> ┆𖤍╰────↯${sections}\n\n> ┃𖤍│➣ TOTAL PUBLIC COMMANDS SHOWN: ${listed.size}\n> ┃𖤍│➣ PRIVATE VIP / OWNER SECURITY COMMANDS ARE HIDDEN\n> ┃𖤍│➣ OFFICIAL CHANNEL: ${officialChannel}\n> ╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩`;
}

function install(sock, runtime) {
  const commands = new Map();
  runtime.aiHistory ||= new Map();
  runtime.aiRateLimits ||= new Map();
  runtime.dmWindows ||= new Map();
  runtime.dmReports ||= new Map();
  runtime.recentErrors ||= [];
  runtime.joinWindows ||= new Map();
  runtime.messageCache ||= new Map();
  runtime.contactCache ||= new Map();
  runtime.statusCache ||= new Map();
  runtime.recentMediaHashes ||= new Map();
  const register = (name, description, handler, options = {}) => {
    commands.set(name, { name, description, handler, implemented: options.implemented !== false, ownerOnly: Boolean(options.ownerOnly), vipOnly: Boolean(options.vipOnly), hiddenFromMenus: Boolean(options.hiddenFromMenus), groupOnly: Boolean(options.groupOnly), adminOnly: Boolean(options.adminOnly), developerOnly: Boolean(options.developerOnly) });
  };
  const mediaTools = installMediaCommands({ sock, runtime, register, commands });
  const advancedMediaSecurity = installAdvancedMediaSecurity({ sock, runtime, register, commands });
  const vipStore = createVipStore();
  const moderation = createGroupModeration({ sock, runtime });
  register('menu', 'Show bot information and menu categories', async ctx => {
    const content = menu(runtime.prefix, commands, runtime.mode);
    const image = runtime.settings?.menuImage
      ? { url: runtime.settings.menuImage }
      : runtime.settings?.avatarUrl
        ? { url: runtime.settings.avatarUrl }
        : await getBrandImage();
    if (image) return sock.sendMessage(ctx.chat, { image, caption: content }, { quoted: ctx.msg });
    return ctx.reply(content);
  });
  register('help', 'Show command help', async ctx => {
    const name = ctx.args[0]?.toLowerCase();
    if (!name) return ctx.reply(menu(runtime.prefix, commands, runtime.mode));
    const item = commands.get(name);
    if (!item || (item.hiddenFromMenus && !runtime.isOwner(ctx.sender))) return ctx.reply(`Unknown command: ${name}`);
    if (item.developerOnly && !runtime.isDeveloper?.(ctx.sender)) return ctx.reply('Developer-only command.');
    if (item.ownerOnly && !runtime.isOwner(ctx.sender)) return ctx.reply('Owner-only command.')
    if (item.vipOnly && !runtime.isOwner(ctx.sender) && !(await vipStore.isVip(ctx.sender))) return ctx.reply('🔒 VIP access required.');
    return ctx.reply(`${runtime.prefix}${item.name}\n${item.description}`);
  });
  register('mode', 'Show or change this paired account command mode', async ctx => {
    const value = String(ctx.args[0] || 'status').toLowerCase();
    if (value === 'status') return ctx.reply(`Current mode: ${runtime.mode}`);
    if (!['public','private'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}mode public|private`);
    if (!runtime.isOwner(ctx.sender)) return ctx.reply('Only the paired account owner can change bot mode.');
    await runtime.setSetting?.('mode', value); runtime.mode = value; return ctx.reply(`Bot mode set to ${value}.`);
  }, { ownerOnly: true });
  register('autorecord', 'Enable or disable recording presence for incoming voice notes', async ctx => {
    const value = String(ctx.args[0] || 'status').toLowerCase(); const current = Boolean(runtime.settings.autorecord);
    if (value === 'status') return ctx.reply(`Auto-record presence: ${current ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}autorecord on|off`);
    await runtime.setSetting?.('autorecord', value === 'on'); return ctx.reply(`Auto-record presence ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  const validImageUrl = value => {
    try {
      const url = new URL(value); const host = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || !host.includes('.') || url.username || url.password || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
      if (/^(0|10|127|169\.254|192\.168)\./.test(host)) return false;
      if (host.includes(':') && (host === '::1' || /^(fc|fd|fe80)/i.test(host))) return false;
      const parts = host.split('.').map(Number); if (parts.length === 4 && parts.every(n=>Number.isInteger(n)&&n>=0&&n<=255) && (parts[0]===172&&parts[1]>=16&&parts[1]<=31 || parts[0]===100&&parts[1]>=64&&parts[1]<=127 || parts[0]>=224)) return false;
      return true;
    } catch { return false; }
  };
  register('setmenuimage', 'Set an HTTPS image URL for the bot menu', async ctx => { const url=ctx.args[0]; if(!validImageUrl(url)) return ctx.reply(`Usage: ${runtime.prefix}setmenuimage https://example.com/menu.jpg`); await runtime.setSetting?.('menuImage',url); return ctx.reply('Menu image URL saved.'); }, { ownerOnly:true });
  register('resetmenuimage', 'Reset the custom bot menu image', async ctx => { await runtime.setSetting?.('menuImage',null); return ctx.reply('Custom menu image cleared.'); }, { ownerOnly:true });
  register('setavatar', 'Set an HTTPS avatar image for the bot menu and avatar command', async ctx => { const url=ctx.args[0]; if(!validImageUrl(url)) return ctx.reply(`Usage: ${runtime.prefix}setavatar https://example.com/avatar.png`); await runtime.setSetting?.('avatarUrl',url); return ctx.reply('Bot avatar URL saved.'); }, { ownerOnly:true });
  register('menuimage', 'Show or send the current bot menu image', async ctx => {
    const image = runtime.settings?.menuImage ? { url: runtime.settings.menuImage } : await getBrandImage();
    if (!image) return ctx.reply('The bot image is unavailable. Check the bundled assets/bot-avatar.png file.');
    return sock.sendMessage(ctx.chat, { image, caption: 'WANNA-CRY THANXIEE menu image.' }, { quoted: ctx.msg });
  });
  register('botavatar', 'Show the configured bot avatar', async ctx => {
    const image = runtime.settings?.avatarUrl ? { url: runtime.settings.avatarUrl } : await getBrandImage();
    if (!image) return ctx.reply('The bot avatar is unavailable. Check the bundled assets/bot-avatar.png file.');
    return sock.sendMessage(ctx.chat, { image, caption: 'WANNA-CRY THANXIEE · OFFICIAL BOT AVATAR' }, { quoted: ctx.msg });
  });
  register('ownerinfo', 'Show the bot developer identity', async ctx => ctx.reply(`BOT DEVELOPER\nName: THANXIEE DEV\nBot: WANNA-CRY THANXIEE\nContact: ${process.env.OWNER_NUMBER ? `${process.env.OWNER_NUMBER.replace(/\D/g,'').slice(0,3)}••••••` : 'Not configured'}`));
  register('botfeatures', 'List implemented bot feature areas', async ctx => ctx.reply('BOT FEATURES\nMulti-user WhatsApp pairing · group moderation · anti-link/anti-spam · welcome/goodbye · polls · reminders · reactions · privacy tools · AI assistant (optional) · encrypted Supabase sessions. Some catalogue commands are still under development.'));
  register('publiccommands', 'Show public command implementation counts', async ctx => { const { uniqueCommands } = require('./catalogue'); const implemented=uniqueCommands.filter(name=>commands.get(name)?.implemented).length; return ctx.reply(`PUBLIC COMMANDS\nCatalogue: ${uniqueCommands.length}\nImplemented: ${implemented}\nPending: ${uniqueCommands.length-implemented}`); });
  register('botrules', 'Show basic bot usage and safety rules', async ctx => ctx.reply('BOT RULES\n1. Respect WhatsApp rules and group admins.\n2. Do not use the bot for spam, harassment or illegal activity.\n3. Use moderation features responsibly.\n4. Protect pairing codes and account sessions.\n5. AI and external provider commands may incur usage charges.'));
  register('terms', 'Show bot service terms summary', async ctx => ctx.reply('TERMS SUMMARY\nUse this bot at your own risk and follow WhatsApp policies. You control each paired WhatsApp account and its group actions. The service does not guarantee uninterrupted free hosting. Never share your session credentials or pairing tokens.'));
  register('privacyinfo', 'Explain how bot session data is stored', async ctx => ctx.reply('PRIVACY SUMMARY\nWhatsApp credentials are encrypted before being stored in private Supabase tables. Each paired account has its own session namespace. The dashboard receives session metadata, not the encryption key or WhatsApp credentials.'));
  register('changelog', 'Show the current bot version and implementation status', async ctx => { const pkg=require('../../package.json'); return ctx.reply(`WANNA-CRY THANXIEE ${pkg.version}\n530 public catalogue entries. Some features remain pending; use .commandcount for the current registry status.`); });
  register('bothelp', 'Show basic bot command help', async ctx => ctx.reply(`BOT HELP\n${runtime.prefix}menu — main menu\n${runtime.prefix}allmenu — public commands\n${runtime.prefix}commandcount — implementation counts\n${runtime.prefix}ping — latency\n${runtime.prefix}owner — developer contact`));
  register('broadcast','Send a message to explicitly mentioned recipients (maximum 10)',async ctx=>{const recipients=[...new Set(ctx.mentioned||[])].slice(0,10);const text=ctx.args.join(' ').trim();if(!recipients.length||!text||text.length>1500)return ctx.reply(`Usage: ${runtime.prefix}broadcast @user1 @user2 message (max 10 recipients)`);runtime.broadcastRate ||= 0;if(Date.now()-runtime.broadcastRate<5*60_000)return ctx.reply('Broadcast is limited to one send every five minutes.');runtime.broadcastRate=Date.now();let sent=0;for(const jid of recipients){try{await sock.sendMessage(jid,{text});sent++;}catch{}}return ctx.reply(`Broadcast delivered to ${sent}/${recipients.length} mentioned recipients.`);},{ownerOnly:true});

  const sendOwnerFeedback = async (ctx, kind) => {
    const text=ctx.args.join(' ').trim(); const owner=String(process.env.OWNER_NUMBER||'').replace(/\D/g,'');
    if(!text||text.length>1500) return ctx.reply(`Usage: ${runtime.prefix}${kind} your message`);
    if(owner.length<8) return ctx.reply('Developer support contact is not configured on this bot host.');
    runtime.supportRate ||= new Map(); const last=runtime.supportRate.get(ctx.sender)||0; if(Date.now()-last<60_000) return ctx.reply('Please wait one minute before sending another support request.'); runtime.supportRate.set(ctx.sender,Date.now());
    try { await sock.sendMessage(`${owner}@s.whatsapp.net`,{text:`WANNA-CRY THANXIEE ${kind.toUpperCase()}\nFrom: ${ctx.sender}\nChat: ${ctx.chat}\nMessage: ${text}`}); return ctx.reply(`${kind} sent to the developer. Thank you.`); }
    catch { return ctx.reply('Could not deliver your message to the developer. Please try again later.'); }
  };
  for (const name of ['feedback','suggest','reportbug','request','support']) register(name, `Send ${name} to the developer`, async ctx => sendOwnerFeedback(ctx,name));
  register('ratebot', 'Rate the bot from one to five stars', async ctx => { const rating=Number(ctx.args[0]); const comment=ctx.args.slice(1).join(' '); if(!Number.isInteger(rating)||rating<1||rating>5) return ctx.reply(`Usage: ${runtime.prefix}ratebot 1-5 optional feedback`); return sendOwnerFeedback({ ...ctx, args: [`Rating: ${rating}/5`, comment].filter(Boolean) },'rating'); });
  for (const [name,key,label] of [['supportgroup','SUPPORT_GROUP_URL','Support group'],['channel','CHANNEL_URL','Official channel'],['website','WEBSITE_URL','Website'],['dashboard','DASHBOARD_URL','Dashboard'],['donate','DONATE_URL','Donation page']]) register(name, `Show configured ${label.toLowerCase()} link`, async ctx => { const url=process.env[key]; return ctx.reply(url && validImageUrl(url) ? `${label}: ${url}` : `${label} link has not been configured.`); });

  register('ping', 'Check bot response', async ctx => {
    const t = Date.now(); await ctx.reply(`Pong! ${Date.now() - t}ms`);
  });
  register('alive', 'Check whether bot is online', async ctx => ctx.reply(`${identity.botName} is alive and running. ✅`));
  register('botinfo', 'Show bot information', async ctx => ctx.reply(`🤖 ${identity.botName}\nOwner: ${identity.ownerName}\nNode: ${process.version}\nPlatform: ${os.platform()}\nPrefix: ${runtime.prefix}`));
  register('runtime', 'Show process uptime', async ctx => ctx.reply(`Runtime: ${fmtDuration(process.uptime() * 1000)}`));
  register('uptime', 'Show process uptime', async ctx => ctx.reply(`Uptime: ${fmtDuration(process.uptime() * 1000)}`));
  register('owner', 'Show bot owner name', async ctx => ctx.reply(`Owner: ${identity.ownerName}`));
  register('grouplink', 'Get group invite link', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    const code = await sock.groupInviteCode(ctx.chat);
    return ctx.reply(`https://chat.whatsapp.com/${code}`);
  }, { groupOnly: true, adminOnly: true });
  register('tagall', 'Mention all group members', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    const meta = await sock.groupMetadata(ctx.chat);
    const mentions = meta.participants.map(p => p.id);
    const body = ctx.args.join(' ') || 'Attention everyone';
    return sock.sendMessage(ctx.chat, { text: `📢 ${body}\n\n${mentions.map(id => `@${id.split('@')[0]}`).join(' ')}`, mentions });
  }, { groupOnly: true, adminOnly: true });
  register('admins', 'List group administrators', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    const meta = await sock.groupMetadata(ctx.chat);
    const admins = meta.participants.filter(p => p.admin);
    return ctx.reply(`Group admins:\n${admins.map(p => `• @${p.id.split('@')[0]}`).join('\n') || 'None'}`, { mentions: admins.map(p => p.id) });
  }, { groupOnly: true });
  for (const [name, action] of [['promote','promote'],['demote','demote'],['kick','remove']]) {
    register(name, `${name} a group member (reply to their message or provide a number)`, async ctx => {
      if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
      let target = ctx.mentioned[0] || ctx.quotedSender;
      if (!target && ctx.args[0]) target = ctx.args[0].replace(/\D/g, '') + '@s.whatsapp.net';
      if (!target) return ctx.reply(`Reply to a member or use ${runtime.prefix}${name} 2637xxxxxxx`);
      await sock.groupParticipantsUpdate(ctx.chat, [target], action);
      return ctx.reply(`Member ${action} action submitted.`);
    }, { groupOnly: true, adminOnly: true });
  }
  register('setprefix', 'Change command prefix', async ctx => {
    if (!ctx.args[0] || ctx.args[0].length > 3 || !/^[^A-Za-z0-9\s]+$/.test(ctx.args[0])) return ctx.reply(`Usage: ${runtime.prefix}setprefix ! (1-3 punctuation characters)`);
    await runtime.setSetting?.('prefix', ctx.args[0]);
    runtime.prefix = ctx.args[0];
    return ctx.reply(`Prefix changed to ${runtime.prefix}`);
  }, { ownerOnly: true });
  register('public', 'Set bot mode to public', async ctx => { await runtime.setSetting?.('mode', 'public'); runtime.mode = 'public'; return ctx.reply('Bot mode: public'); }, { ownerOnly: true });
  register('private', 'Set bot mode to private', async ctx => { await runtime.setSetting?.('mode', 'private'); runtime.mode = 'private'; return ctx.reply('Bot mode: private'); }, { ownerOnly: true });
  register('restartinfo', 'Show restart guidance', async ctx => ctx.reply('Restart the Render service from its dashboard. This command does not restart the host.'), { ownerOnly: true });
  register('setowner', 'Owner identity is locked in source code', async ctx => ctx.reply('Owner identity is locked and cannot be changed using bot commands.'), { ownerOnly: true });
  register('setnamebot', 'Bot identity is locked in source code', async ctx => ctx.reply('Bot identity is locked and cannot be changed using bot commands.'), { ownerOnly: true });

  register('all-menu', 'Show the public command catalogue (VIP and owner controls are excluded)', async ctx => ctx.reply(allMenu(runtime.prefix, commands)));
  register('version', 'Show bot version', async ctx => ctx.reply(`${identity.botName}\nVersion: ${require('../../package.json').version}`));
  register('commandcount', 'Show accurate registered and implemented command counts', async ctx => { const missing = uniqueCommands.filter(name => !commands.has(name)); const publicItems = uniqueCommands.map(name => commands.get(name)).filter(Boolean); const publicImplemented = publicItems.filter(item => item.implemented).length; const publicPending = publicItems.length - publicImplemented; const implemented = [...commands.values()].filter(item => item.implemented).length; const pending = commands.size - implemented; const privateCount = [...commands.values()].filter(item => item.hiddenFromMenus).length; return ctx.reply(`╭┈〔 𝙲𝙾𝙼𝙼𝙰𝙽𝙳 𝙰𝚄𝙳𝙸𝚃 〕\n> ┆𖤍╭────↯\n┃𖤍│➣ Public catalogue names: ${uniqueCommands.length}\n┃𖤍│➣ Public implemented: ${publicImplemented}\n┃𖤍│➣ Public pending: ${publicPending}\n┃𖤍│➣ All registered handlers: ${commands.size}\n┃𖤍│➣ All implemented handlers: ${implemented}\n┃𖤍│➣ All pending handlers: ${pending}\n┃𖤍│➣ Hidden security handlers: ${privateCount}\n┃𖤍│➣ Missing catalogue handlers: ${missing.length}\n┃𖤍│➣ Registry: ${missing.length ? 'INCOMPLETE' : 'COMPLETE'}\n┃𖤍│➣ Feature status: ${pending ? 'PARTIAL — SOME COMMANDS ARE STUBS' : 'ALL REGISTERED HANDLERS IMPLEMENTED'}\n${missing.length ? `┃𖤍│➣ Missing: ${missing.join(', ')}\n` : ''}> ┆𖤍╰────↯\n╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩`); });
  register('unpromote', 'Remove group administrator status', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    let target = ctx.mentioned[0] || ctx.quotedSender;
    if (!target && ctx.args[0]) target = ctx.args[0].replace(/\D/g, '') + '@s.whatsapp.net';
    if (!target) return ctx.reply(`Reply to a member or use ${runtime.prefix}unpromote 2637xxxxxxx`);
    await sock.groupParticipantsUpdate(ctx.chat, [target], 'demote');
    return ctx.reply('Member demotion action submitted.');
  }, { groupOnly: true, adminOnly: true });
  register('remove', 'Remove a group member (alias of kick)', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    let target = ctx.mentioned[0] || ctx.quotedSender;
    if (!target && ctx.args[0]) target = ctx.args[0].replace(/\D/g, '') + '@s.whatsapp.net';
    if (!target) return ctx.reply(`Reply to a member or use ${runtime.prefix}remove 2637xxxxxxx`);
    await sock.groupParticipantsUpdate(ctx.chat, [target], 'remove');
    return ctx.reply('Member removal action submitted.');
  }, { groupOnly: true, adminOnly: true });

  // VIP access is separate from owner authentication. Passcodes are one-time,
  // target-number-bound, stored only as HMAC hashes, and redeemed atomically in Supabase.
  register('vip-create', 'Developer: create a one-time, number-bound VIP passcode', async ctx => {
    const targetNumber = normalizeNumber(ctx.args[0]);
    if (targetNumber.length < 8 || targetNumber.length > 15) {
      return ctx.reply(`Usage: ${runtime.prefix}vip-create 2637XXXXXXXX [code-expiry] [VIP-session]\nExample: ${runtime.prefix}vip-create 263771234567 10m 2h`);
    }
    const codeTtl = parseDurationMinutes(ctx.args[1] || '10m');
    const sessionTtl = parseDurationMinutes(ctx.args[2] || '1h');
    if (!codeTtl || codeTtl > 1440 || !sessionTtl || sessionTtl > 525600) {
      return ctx.reply('Passcode expiry must be 1 minute–24 hours; VIP duration must be 1 minute–365 days. Examples: 10m, 2h, 30d.');
    }
    const targetJid = `${targetNumber}@s.whatsapp.net`;
    const result = await vipStore.createPasscode(targetJid, codeTtl, sessionTtl, ctx.sender);
    const expiryText = new Date(result.expiresAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare' });
    // Never disclose a newly generated passcode in a group chat.
    await sock.sendMessage(ctx.sender, { text: `🔐 WANNA CRY VIP PASSCODE\n\nPasscode: ${result.code}\nAssigned number: ${targetNumber}\nRedeem within: ${ctx.args[1] || '10m'}\nPasscode expires: ${expiryText} (Harare)\nVIP access after redemption: ${ctx.args[2] || '1h'}\n\nThis passcode is single-use and bound to the assigned number. Do not share it.` });
    return ctx.reply(`VIP passcode generated and delivered privately to your owner chat for ${targetNumber}.`);
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip', 'Redeem a personal VIP passcode', async ctx => {
    const code = String(ctx.args[0] || '').trim();
    if (!/^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/i.test(code)) {
      return ctx.reply(`Usage: ${runtime.prefix}vip XXXX-XXXX-XXXX-XXXX`);
    }
    const accepted = await vipStore.redeem(code, ctx.sender);
    return ctx.reply(accepted
      ? `✅ VIP access activated. Use ${runtime.prefix}vip-menu. Your access will expire automatically.`
      : '❌ Passcode invalid, expired, already used, assigned to another number, or temporarily locked after too many attempts.');
  });

  const shadowEnforcementCommands = [
    'report','reports','investigate','casefile','modcase','watchlist','flaguser',
    'tempban','softban','hardban','shadowban','globalban','unglobalban','massban',
    'massunban','blacklist','unblacklist','threatlevel','riskscore','trusted',
    'untrusted','autosuspend','autoban','enforce','amnesty','exportcase'
  ];
  const ownerCriticalShadowCommands = new Set([
    'tempban','softban','hardban','shadowban','globalban','unglobalban',
    'massban','massunban','blacklist','unblacklist','autosuspend','autoban','enforce','amnesty'
  ]);
  function shadowMenu(ctx) {
    const now = new Date();
    const { date } = todayParts();
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Harare', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now);
    const user = normalizeNumber(ctx.sender) || 'Unknown';
    const commandsText = shadowEnforcementCommands.map(n => `┃𖤍│➣ ${runtime.prefix}${n}`).join('\n');
    return `┆𖤍╭────↯\n` +
      `┃𖤍│➣ Owner   : ${identity.ownerName}\n` +
      `┃𖤍│➣ Bot     : ${identity.botName}\n` +
      `┃𖤍│➣ Version : v${require('../../package.json').version}\n` +
      `┃𖤍│➣ Prefix  : [ ${runtime.prefix} ]\n` +
      `┃𖤍│➣ Mode    : ${runtime.mode === 'private' ? 'Private' : 'Public'}\n` +
      `┃𖤍│➣ Uptime  : ${fmtDuration(process.uptime() * 1000)}\n` +
      `┃𖤍│➣ User    : ${user}\n` +
      `┃𖤍│➣ Date    : ${date}\n` +
      `┃𖤍│➣ Time    : ${time}\n` +
      `┃𖤍│➣ Cmds    : ${commands.size}+\n` +
      `┆𖤍╰────↯\n\n` +
      `〔 SHADOW ENFORCEMENT 〕\n┆𖤍╭────↯\n${commandsText}\n┆𖤍╰────↯\n\n` +
      `┃𖤍│➣ ${runtime.prefix}vip-dashboard — VIP status\n` +
      `┃𖤍│➣ ${runtime.prefix}vip-session — Session expiry\n` +
      `┆𖤍╰────↯\n` +
      `╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩\n\n` +
      `Powered by : THANXIEE DEV`;
  }
  register('vip-menu', 'Open the protected VIP and Shadow Enforcement menu', async ctx => ctx.reply(shadowMenu(ctx)), { vipOnly: true, hiddenFromMenus: true });
  register('shadow-menu', 'Open the protected Shadow Enforcement menu', async ctx => ctx.reply(shadowMenu(ctx)), { vipOnly: true, hiddenFromMenus: true });


  register('vip-dashboard', 'VIP-only dashboard', async ctx => {
    const session = await vipStore.isVip(ctx.sender);
    return ctx.reply(`🔐 WANNA CRY VIP\nStatus: ACTIVE\nExpires: ${new Date(session.expires_at).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} (Harare)`);
  }, { vipOnly: true, hiddenFromMenus: true });

  register('vip-session', 'Check current VIP session', async ctx => {
    const session = await vipStore.isVip(ctx.sender);
    return ctx.reply(`VIP access active until ${new Date(session.expires_at).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} (Harare).`);
  }, { vipOnly: true, hiddenFromMenus: true });

  register('vip-revoke', 'Owner: revoke a user VIP session', async ctx => {
    const targetNumber = normalizeNumber(ctx.args[0]);
    if (targetNumber.length < 8 || targetNumber.length > 15) return ctx.reply(`Usage: ${runtime.prefix}vip-revoke 2637XXXXXXXX`);
    await vipStore.revoke(`${targetNumber}@s.whatsapp.net`);
    return ctx.reply(`VIP access revoked for ${targetNumber}.`);
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip-revoke-code', 'Owner: revoke an unused VIP passcode', async ctx => {
    const code = String(ctx.args[0] || '').trim();
    if (!/^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/i.test(code)) return ctx.reply(`Usage: ${runtime.prefix}vip-revoke-code XXXX-XXXX-XXXX-XXXX`);
    await vipStore.revokePasscode(code);
    return ctx.reply('Passcode revocation submitted.');
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip-lock', 'Owner: immediately revoke all active VIP sessions', async ctx => {
    await vipStore.lockAll();
    return ctx.reply('🔒 All active VIP sessions have been revoked.');
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip-members', 'Owner: list registered VIP members and expiry dates', async ctx => {
    const members = await vipStore.listMembers({ limit: 30, search: ctx.args[0] || '' });
    if (!members.length) return ctx.reply('No VIP members are registered yet.');
    const rows = members.map(m => `${normalizeNumber(m.jid)} | ${m.status.toUpperCase()} | ${new Date(m.expires_at).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} CAT`);
    return ctx.reply(`🔐 VIP MEMBER REGISTER (latest ${rows.length})\n\n${rows.join('\n')}\n\nFull register: owner dashboard.`);
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip-status', 'Owner: check a user VIP session', async ctx => {
    const targetNumber = normalizeNumber(ctx.args[0]);
    if (targetNumber.length < 8 || targetNumber.length > 15) return ctx.reply(`Usage: ${runtime.prefix}vip-status 2637XXXXXXXX`);
    const session = await vipStore.isVip(`${targetNumber}@s.whatsapp.net`);
    return ctx.reply(session
      ? `VIP ACTIVE for ${targetNumber}\nExpires: ${new Date(session.expires_at).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} (Harare)`
      : `No active VIP session for ${targetNumber}.`);
  }, { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  register('vip-access', 'Owner-only VIP access management panel', async ctx => ctx.reply(
    `🔐 WANNA-CRY VIP ACCESS MANAGEMENT\n\n` +
    `Owner controls (owner only):\n` +
    `${runtime.prefix}vip-create 2637XXXXXXXX [10m] [2h] — create a number-bound passcode\n` +
    `${runtime.prefix}vip-status 2637XXXXXXXX — check access\n` +
    `${runtime.prefix}vip-members — view the VIP register and expiry dates\n` +
    `${runtime.prefix}vip-revoke 2637XXXXXXXX — revoke a member\n` +
    `${runtime.prefix}vip-revoke-code CODE — revoke an unused code\n` +
    `${runtime.prefix}vip-lock — revoke all active VIP sessions\n\n` +
    `VIP members can only redeem their own passcode and use the VIP menu. They cannot manage access.`
  ), { ownerOnly: true, developerOnly: true, hiddenFromMenus: true });

  function parseDurationMinutes(value) {
    const match = /^(\d{1,4})(m|h|d)$/i.exec(String(value || ''));
    if (!match) return null;
    const amount = Number(match[1]);
    const factor = { m: 1, h: 60, d: 1440 }[match[2].toLowerCase()];
    const minutes = amount * factor;
    return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
  }

  const menuRoutes = [
    ['group-menu', t => t.startsWith('GROUP MANAGEMENT'), 'GROUP COMMANDS'],
    ['mute-menu', t => t.startsWith('MUTE CENTRE'), 'MUTE COMMANDS'],
    ['antilink-menu', t => t.startsWith('ANTI-LINK CENTRE'), 'ANTI-LINK COMMANDS'],
    ['security-menu', t => t.startsWith('ANTI-SECURITY'), 'ANTI-SECURITY COMMANDS'],
    ['reaction-menu', t => t.startsWith('REACTION'), 'REACTION COMMANDS'],
    ['diagnostic-menu', t => t.startsWith('DIAGNOSTIC') || t === 'ANTI-DM CENTRE', 'DIAGNOSTIC COMMANDS'],
    ['ai-menu', t => t.startsWith('AI ASSISTANT'), 'AI COMMANDS'],
    ['download-menu', t => t.startsWith('DOWNLOAD CENTRE'), 'DOWNLOAD COMMANDS'],
    ['media-menu', t => t.startsWith('MEDIA TOOLS'), 'MEDIA COMMANDS'],
    ['sticker-menu', t => t.startsWith('STICKER TOOLS'), 'STICKER COMMANDS'],
    ['fun-menu', t => t === 'FUN CENTRE', 'FUN COMMANDS'],
    ['games-menu', t => t === 'GAMES CENTRE', 'GAME COMMANDS'],
    ['search-menu', t => t === 'SEARCH CENTRE', 'SEARCH COMMANDS'],
    ['utility-menu', t => t.startsWith('UTILITY CENTRE'), 'UTILITY COMMANDS'],
    ['settings-menu', t => t.startsWith('BOT SETTINGS'), 'BOT SETTINGS COMMANDS'],
    ['admin-menu', t => t === 'ADMIN UTILITIES', 'ADMIN COMMANDS'],
    ['owner-menu', t => t.startsWith('OWNER-PUBLIC UTILITIES'), 'OWNER/PUBLIC COMMANDS'],
    ['privacy-menu', t => t === 'PRIVACY CENTRE', 'PRIVACY COMMANDS'],
    ['automation-menu', t => t === 'AUTOMATION CENTRE', 'AUTOMATION COMMANDS'],
    ['status-menu', t => t === 'STATUS CENTRE', 'STATUS COMMANDS'],
    ['contact-menu', t => t === 'CONTACT CENTRE', 'CONTACT COMMANDS'],
    ['text-menu', t => t === 'TEXT TOOLS', 'TEXT COMMANDS'],
    ['chat-menu', t => t === 'CHAT MANAGEMENT', 'CHAT COMMANDS'],
    ['staff-menu', t => t === 'STAFF MANAGEMENT CENTRE' || t === 'ANTI-SECURITY V - METADATA', 'STAFF COMMANDS']
  ];
  for (const [commandName, predicate, heading] of menuRoutes) {
    register(commandName, `Show ${heading.toLowerCase()}`, async ctx => ctx.reply(categoryMenu(runtime.prefix, predicate, heading, commands)));
  }

  // Batch 1: local-only utility, text and miscellaneous commands.
  // These handlers do not depend on third-party APIs and therefore work offline.
  const textArg = ctx => ctx.args.join(' ').trim();
  const requireText = (ctx, label = 'text') => {
    const value = textArg(ctx);
    return value ? value : null;
  };
  const textHandlers = {
    reverse: async ctx => { const v = requireText(ctx); return ctx.reply(v ? [...v].reverse().join('') : `Usage: ${runtime.prefix}reverse some text`); },
    fliptext: async ctx => { const v = requireText(ctx); const map = {'a':'ɐ','b':'q','c':'ɔ','d':'p','e':'ǝ','f':'ɟ','g':'ƃ','h':'ɥ','i':'ᴉ','j':'ɾ','k':'ʞ','l':'ן','m':'ɯ','n':'u','o':'o','p':'d','q':'b','r':'ɹ','s':'s','t':'ʇ','u':'n','v':'ʌ','w':'ʍ','x':'x','y':'ʎ','z':'z','?':'¿','!':'¡','(' : ')',')':'('}; return ctx.reply(v ? [...v].reverse().map(c => map[c.toLowerCase()] || c).join('') : `Usage: ${runtime.prefix}fliptext some text`); },
    uppercase: async ctx => { const v = requireText(ctx); return ctx.reply(v ? v.toLocaleUpperCase() : `Usage: ${runtime.prefix}uppercase text`); },
    lowercase: async ctx => { const v = requireText(ctx); return ctx.reply(v ? v.toLocaleLowerCase() : `Usage: ${runtime.prefix}lowercase TEXT`); },
    titlecase: async ctx => { const v = requireText(ctx); return ctx.reply(v ? v.toLocaleLowerCase().replace(/(^|\s|[-'])\p{L}/gu, m => m.toLocaleUpperCase()) : `Usage: ${runtime.prefix}titlecase some text`); },
    wordcount: async ctx => { const v = requireText(ctx); return ctx.reply(v ? `Words: ${v.split(/\s+/).filter(Boolean).length}\nCharacters: ${[...v].length}` : `Usage: ${runtime.prefix}wordcount text`); },
    charcount: async ctx => { const v = requireText(ctx); return ctx.reply(v ? `Characters (with spaces): ${[...v].length}\nCharacters (without spaces): ${[...v.replace(/\s/g,'')].length}` : `Usage: ${runtime.prefix}charcount text`); },
    extractlinks: async ctx => { const v = requireText(ctx); const found = v?.match(/https?:\/\/[^\s<>]+/gi) || []; return ctx.reply(found.length ? found.join('\n') : 'No HTTP/HTTPS links found.'); },
    extractemails: async ctx => { const v = requireText(ctx); const found = v?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []; return ctx.reply(found.length ? [...new Set(found)].join('\n') : 'No email addresses found.'); },
    extractnumbers: async ctx => { const v = requireText(ctx); const found = v?.match(/\+?\d[\d\s().-]{5,}\d/g) || []; return ctx.reply(found.length ? found.join('\n') : 'No likely phone numbers found.'); },
    textclean: async ctx => { const v = requireText(ctx); return ctx.reply(v ? v.replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/[ \t]+/g,' ').replace(/\s*\n\s*/g,'\n').trim() : `Usage: ${runtime.prefix}textclean text`); },
    textcompare: async ctx => { const split = textArg(ctx).split('|'); if (split.length < 2) return ctx.reply(`Usage: ${runtime.prefix}textcompare first text | second text`); const a=split[0].trim(), b=split.slice(1).join('|').trim(); return ctx.reply(`Text 1: ${a}\nText 2: ${b}\nSame: ${a===b?'Yes':'No'}\nLength difference: ${Math.abs([...a].length-[...b].length)}`); },
    fancy: async ctx => { const v=requireText(ctx); if(!v) return ctx.reply(`Usage: ${runtime.prefix}fancy text`); const styles=[['𝐛𝐨𝐥𝐝',c=>{const n=c.codePointAt(0);return n>=65&&n<=90?String.fromCodePoint(0x1D400+n-65):n>=97&&n<=122?String.fromCodePoint(0x1D41A+n-97):c;}],['𝑠𝑒𝑟𝑖𝑓',c=>{const n=c.codePointAt(0);return n>=65&&n<=90?String.fromCodePoint(0x1D468+n-65):n>=97&&n<=122?String.fromCodePoint(0x1D482+n-97):c;}]]; return ctx.reply(styles.map(([name,fn])=>`${name}: ${[...v].map(fn).join('')}`).join('\n')); },
    styletext: async ctx => { const v=requireText(ctx); return ctx.reply(v ? `𝗕𝗼𝗹𝗱: ${v}\n𝘐𝘵𝘢𝘭𝘪𝘤: ${v}\nＭｏｎｏ: ${v}` : `Usage: ${runtime.prefix}styletext text`); },
    emojify: async ctx => { const v=requireText(ctx); return ctx.reply(v ? [...v].map(c=>/[a-z]/i.test(c)?`${c.toLowerCase()}️⃣`:c).join('') : `Usage: ${runtime.prefix}emojify text`); },
    binary: async ctx => { const v=requireText(ctx); return ctx.reply(v ? [...Buffer.from(v,'utf8')].map(n=>n.toString(2).padStart(8,'0')).join(' ') : `Usage: ${runtime.prefix}binary text`); },
    ascii: async ctx => { const v=requireText(ctx); return ctx.reply(v ? [...v].map(c=>`${c}: ${c.codePointAt(0)}`).join('\n') : `Usage: ${runtime.prefix}ascii text`); },
    typewriter: async ctx => { const v=requireText(ctx); return ctx.reply(v ? [...v].join(' ') : `Usage: ${runtime.prefix}typewriter text`); },
    textmaker: async ctx => { const v=requireText(ctx); return ctx.reply(v ? `╭┈〔 TEXT MAKER 〕\n> ${v}\n╰┄┄┄┄┄┄┄┄┄┄┄〩` : `Usage: ${runtime.prefix}textmaker text`); },
    count: async ctx => { const v=requireText(ctx); return ctx.reply(v ? `Items: ${v.split(/[\s,]+/).filter(Boolean).length}` : `Usage: ${runtime.prefix}count items`); }
  };
  for (const [name, handler] of Object.entries(textHandlers)) register(name, `Offline text utility: ${name}`, handler);

  register('time', 'Show the current time in the paired account time zone', async ctx => { const zone = runtime.settings?.timezone || 'Africa/Harare'; return ctx.reply(`Time (${zone}): ${new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date())}`); });
  register('date', 'Show the current date in the paired account time zone', async ctx => { const zone = runtime.settings?.timezone || 'Africa/Harare'; return ctx.reply(`Date (${zone}): ${new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'long',day:'2-digit',month:'long',year:'numeric'}).format(new Date())}`); });
  register('uuid', 'Generate a random UUID', async ctx => ctx.reply(crypto.randomUUID()));
  register('random', 'Generate a random number; optional min and max', async ctx => { const min=Number(ctx.args[0]??1), max=Number(ctx.args[1]??100); if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||max<min||max-min>1e9) return ctx.reply(`Usage: ${runtime.prefix}random [minimum] [maximum]`); return ctx.reply(`Random number: ${crypto.randomInt(min,max+1)}`); });
  register('password', 'Generate a cryptographically random password', async ctx => { const n=Number(ctx.args[0]||16); if(!Number.isInteger(n)||n<8||n>64) return ctx.reply(`Usage: ${runtime.prefix}password [8-64]`); const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-'; let out=''; for(let i=0;i<n;i++) out+=alphabet[crypto.randomInt(alphabet.length)]; return ctx.reply(`Generated password (${n} characters):\n${out}\nKeep it private and store it securely.`); });
  register('base64', 'Encode or decode Base64; use decode as first argument to decode', async ctx => { const decode=(ctx.args[0]||'').toLowerCase()==='decode'; const raw=decode?ctx.args.slice(1).join(' '):textArg(ctx); if(!raw) return ctx.reply(`Usage: ${runtime.prefix}base64 text OR ${runtime.prefix}base64 decode encoded_text`); try { if(decode){const clean=raw.replace(/\s/g,''); if(!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)||clean.length%4===1) throw Error('invalid'); const b=Buffer.from(clean,'base64'); if(b.toString('base64').replace(/=+$/,'')!==clean.replace(/=+$/,'')) throw Error('invalid'); return ctx.reply(b.toString('utf8'));} return ctx.reply(Buffer.from(raw,'utf8').toString('base64')); } catch { return ctx.reply('Invalid Base64 input.'); } });
  register('hash', 'Create a SHA-256 hash of text', async ctx => { const v=textArg(ctx); return ctx.reply(v?crypto.createHash('sha256').update(v).digest('hex'):`Usage: ${runtime.prefix}hash text`); });
  register('calculator', 'Calculate a basic arithmetic expression', async ctx => { const expression=textArg(ctx); if(!expression||!/^[\d\s()+\-*/%.]+$/.test(expression)||expression.length>120) return ctx.reply(`Usage: ${runtime.prefix}calculator (12 + 8) * 2`); try { const result=vm.runInNewContext(expression,Object.create(null),{timeout:50}); if(typeof result!=='number'||!Number.isFinite(result)) throw Error('invalid'); return ctx.reply(`Result: ${result}`); } catch { return ctx.reply('Invalid arithmetic expression.'); } });
  register('unitconvert', 'Convert common length, mass and temperature units', async ctx => { const [amountRaw,fromRaw,toRaw]=ctx.args; const amount=Number(amountRaw), from=(fromRaw||'').toLowerCase(), to=(toRaw||'').toLowerCase(); if(!Number.isFinite(amount)||!from||!to) return ctx.reply(`Usage: ${runtime.prefix}unitconvert 10 km mi`); const units={m:1,km:1000,cm:.01,mm:.001,mi:1609.344,ft:.3048,in:.0254,kg:1,g:.001,lb:.45359237,oz:.028349523125}; if(from==='c'&&to==='f') return ctx.reply(`${amount} °C = ${(amount*9/5+32).toFixed(2)} °F`); if(from==='f'&&to==='c') return ctx.reply(`${amount} °F = ${((amount-32)*5/9).toFixed(2)} °C`); if(units[from]&&units[to]&&((['m','km','cm','mm','mi','ft','in'].includes(from)&&['m','km','cm','mm','mi','ft','in'].includes(to))||(['kg','g','lb','oz'].includes(from)&&['kg','g','lb','oz'].includes(to)))) return ctx.reply(`${amount} ${from} = ${Number((amount*units[from]/units[to]).toFixed(6))} ${to}`); return ctx.reply('Supported: m/km/cm/mm/mi/ft/in, kg/g/lb/oz, and C/F.'); });
  register('define', 'Explain a word using a built-in basic dictionary hint', async ctx => { const word=textArg(ctx).toLowerCase(); const common={bot:'A software program that performs automated tasks.',api:'An interface that lets software systems communicate.',cpu:'The central processing unit of a computer.',ram:'Volatile working memory used by a computer.',internet:'A worldwide network of connected computer networks.',cybersecurity:'The practice of protecting systems, networks and data from digital attacks.'}; return ctx.reply(word?(common[word]||`No offline definition is available for “${word}”. An online dictionary integration is required for broader definitions.`):`Usage: ${runtime.prefix}define word`); });
  register('dictionary', 'Look up a basic offline definition', async ctx => { const word=textArg(ctx).toLowerCase(); const common={bot:'A software program that performs automated tasks.',api:'An interface that lets software systems communicate.',cpu:'The central processing unit of a computer.',ram:'Volatile working memory used by a computer.',internet:'A worldwide network of connected computer networks.',cybersecurity:'The practice of protecting systems, networks and data from digital attacks.'}; return ctx.reply(word?(common[word]||`No offline definition is available for “${word}”.`):`Usage: ${runtime.prefix}dictionary word`); });
  register('contact', 'Show the bot owner contact number', async ctx => ctx.reply(`Owner contact: ${identity.ownerNumber || 'Not configured in src/config/owner.js'}`));
  register('prefix', 'Show the current command prefix', async ctx => ctx.reply(`Current prefix: ${runtime.prefix}`));
  register('setprefixinfo', 'Show prefix change instructions', async ctx => ctx.reply(`Current prefix: ${runtime.prefix}\nOwner can change it with ${runtime.prefix}setprefix !`));
  register('credits', 'Show project credits', async ctx => ctx.reply(`${identity.botName}\nDeveloped and maintained by ${identity.ownerName}.\nWhatsApp automation powered by Baileys.`));
  register('about', 'Show bot information', async ctx => ctx.reply(`${identity.botName} is a WhatsApp automation project.\nVersion: ${require('../../package.json').version}\nRuntime: Node.js ${process.version}`));
  register('profile', 'Show your WhatsApp profile identity', async ctx => { const n=normalizeNumber(ctx.sender)||'Unavailable'; return ctx.reply(`Your WhatsApp number: ${n}\nName: ${ctx.pushName||'Not provided'}`); });
  register('myinfo', 'Show your WhatsApp identity', async ctx => { const n=normalizeNumber(ctx.sender)||'Unavailable'; return ctx.reply(`Number: ${n}\nName: ${ctx.pushName||'Not provided'}\nChat: ${ctx.isGroup?'Group':'Private'}`); });
  register('membercount', 'Count members in the current group', async ctx => { if(!ctx.isGroup) return ctx.reply('This command only works in groups.'); const m=await sock.groupMetadata(ctx.chat); return ctx.reply(`Group members: ${m.participants.length}`); }, {groupOnly:true});
  register('groupcount', 'Count members in the current group', async ctx => { if(!ctx.isGroup) return ctx.reply('This command only works in groups.'); const m=await sock.groupMetadata(ctx.chat); return ctx.reply(`Group members: ${m.participants.length}`); }, {groupOnly:true});
  register('groupdescription', 'Show current group description', async ctx => { if(!ctx.isGroup) return ctx.reply('This command only works in groups.'); const m=await sock.groupMetadata(ctx.chat); return ctx.reply(m.desc||'This group has no description.'); }, {groupOnly:true});
  register('groupbio', 'Show current group description', async ctx => { if(!ctx.isGroup) return ctx.reply('This command only works in groups.'); const m=await sock.groupMetadata(ctx.chat); return ctx.reply(m.desc||'This group has no description.'); }, {groupOnly:true});

  // Bot-internal staff roles and group event history. These roles do NOT grant
  // WhatsApp administrator privileges; WhatsApp permissions remain authoritative.
  async function staffConfig(ctx) { const c = await readPolicy(ctx); return Array.isArray(c.staff) ? c.staff : []; }
  async function saveStaff(ctx, staff, action, target) {
    await moderation.set(ctx.chat, 'staff', staff.slice(-100));
    const c = await readPolicy(ctx); const log = Array.isArray(c.staff_activity) ? c.staff_activity : [];
    await moderation.set(ctx.chat, 'staff_activity', [...log, { action, target, by: ctx.sender, at: new Date().toISOString() }].slice(-100));
  }
  const staffTarget = ctx => ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null);
  register('staff', 'Show bot-internal staff roles for this group', async ctx => { const staff = await staffConfig(ctx); return ctx.reply(staff.length ? `GROUP STAFF\n${staff.map(s=>`• @${s.jid.split('@')[0]} — ${s.role}${s.onDuty ? ' (on duty)' : ''}`).join('\n')}` : 'No bot-internal staff roles configured.', { mentions: staff.map(s=>s.jid) }); }, { groupOnly: true });
  register('stafflist', 'List bot-internal group staff', async ctx => commands.get('staff').handler(ctx), { groupOnly: true });
  register('staffadd', 'Add a member to the bot-internal staff list', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = staffTarget(ctx); if (!target) return ctx.reply(`Usage: ${runtime.prefix}staffadd @member [role]`); const staff = await staffConfig(ctx); if (staff.some(s=>sameJid(s.jid,target))) return ctx.reply('That member is already on the staff list.'); const role = ctx.args[1] || 'moderator'; if (!['moderator','senior','helper','support'].includes(role)) return ctx.reply('Roles: moderator, senior, helper, support.'); staff.push({ jid: target, role, permissions: [], onDuty: false, addedAt: new Date().toISOString() }); await saveStaff(ctx, staff, 'add', target); return ctx.reply(`@${target.split('@')[0]} added as ${role}. This is a bot-internal role, not WhatsApp admin.` , { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('staffremove', 'Remove a member from the bot-internal staff list', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = staffTarget(ctx); if (!target) return ctx.reply(`Usage: ${runtime.prefix}staffremove @member`); const staff = await staffConfig(ctx); const next = staff.filter(s=>!sameJid(s.jid,target)); await saveStaff(ctx, next, 'remove', target); return ctx.reply(`Staff role removed for @${target.split('@')[0]}.`, { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name,role] of [['staffpromote','senior'],['staffdemote','moderator']]) register(name, `${name} a bot-internal staff member`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = staffTarget(ctx); if (!target) return ctx.reply(`Usage: ${runtime.prefix}${name} @member`); const staff = await staffConfig(ctx); const member = staff.find(s=>sameJid(s.jid,target)); if (!member) return ctx.reply('That member is not on the staff list.'); member.role = role; await saveStaff(ctx, staff, name, target); return ctx.reply(`@${target.split('@')[0]} role set to ${role}.`, { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('staffinfo', 'Show a bot-internal staff member profile', async ctx => { const target = staffTarget(ctx) || ctx.sender; const member = (await staffConfig(ctx)).find(s=>sameJid(s.jid,target)); return ctx.reply(member ? `STAFF INFO\nMember: ${member.jid}\nRole: ${member.role}\nDuty: ${member.onDuty ? 'ON' : 'OFF'}\nPermissions: ${(member.permissions || []).join(', ') || 'None'}` : 'That member is not on the staff list.'); }, { groupOnly: true });
  register('staffroles', 'List available bot-internal staff roles', async ctx => ctx.reply('STAFF ROLES\nmoderator — basic group support\nsenior — experienced moderator\nhelper — member assistance\nsupport — user support\nThese roles do not grant WhatsApp administrator permissions.'), { groupOnly: true });
  register('staffpermissions', 'Show bot-internal staff permission names', async ctx => ctx.reply('STAFF PERMISSIONS\nmoderate · manage_links · manage_welcome · support_members\nThese are recorded role labels only; they do not bypass WhatsApp admin checks.'), { groupOnly: true });
  for (const [name,grant] of [['staffgrant',true],['staffrevoke',false]]) register(name, `${grant ? 'Grant' : 'Revoke'} a bot-internal staff permission`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = staffTarget(ctx); const permission = ctx.args[1]; const allowed = ['moderate','manage_links','manage_welcome','support_members']; if (!target || !allowed.includes(permission)) return ctx.reply(`Usage: ${runtime.prefix}${name} @member ${allowed.join('|')}`); const staff = await staffConfig(ctx); const member = staff.find(s=>sameJid(s.jid,target)); if (!member) return ctx.reply('That member is not on the staff list.'); const permissions = new Set(member.permissions || []); if (grant) permissions.add(permission); else permissions.delete(permission); member.permissions = [...permissions]; await saveStaff(ctx, staff, name, target); return ctx.reply(`${permission} ${grant ? 'granted to' : 'revoked from'} @${target.split('@')[0]}.`, { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name,duty] of [['staffduty',null],['staffonduty',true],['staffoffduty',false]]) register(name, 'Update a bot-internal staff duty status', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = staffTarget(ctx) || ctx.sender; const staff = await staffConfig(ctx); const member = staff.find(s=>sameJid(s.jid,target)); if (!member) return ctx.reply('That member is not on the staff list.'); const value = duty === null ? !member.onDuty : duty; member.onDuty = value; await saveStaff(ctx, staff, name, target); return ctx.reply(`Staff duty is ${value ? 'ON' : 'OFF'} for @${target.split('@')[0]}.`, { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('staffactivity', 'Show recent bot-internal staff actions', async ctx => { const c = await readPolicy(ctx); const log = c.staff_activity || []; return ctx.reply(log.length ? `STAFF ACTIVITY\n${log.slice(-20).reverse().map(e=>`• ${e.action}: ${e.target} (${new Date(e.at).toLocaleString()})`).join('\n')}` : 'No staff activity recorded.'); }, { groupOnly: true });
  register('staffwarnings', 'Show warning counts for listed staff members', async ctx => { const c = await readPolicy(ctx); const staff = await staffConfig(ctx); const warnings = c.warnings || {}; const rows = staff.map(s=>`${s.jid.split('@')[0]}: ${warnings[s.jid] || 0}`); return ctx.reply(rows.length ? `STAFF WARNINGS\n${rows.join('\n')}` : 'No staff members configured.'); }, { groupOnly: true });
  register('staffreport', 'Send a staff report to the group', async ctx => { try { await requireGroupAdminAndBot(ctx); const text = ctx.args.join(' ').trim(); if (!text || text.length > 1000) return ctx.reply(`Usage: ${runtime.prefix}staffreport report text`); return sock.sendMessage(ctx.chat, { text: `STAFF REPORT\n${text}` }); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });

  // Join-request moderation, warnings and group welcome/goodbye automation.
  register('listrequest', 'List pending group join requests', async ctx => {
    try { await requireBotAdmin(ctx); const requests = await sock.groupRequestParticipantsList(ctx.chat); return ctx.reply(requests?.length ? `PENDING JOIN REQUESTS (${requests.length})\n${requests.map((r,i)=>`${i+1}. ${r.jid || r.id || 'Unknown'}`).join('\n')}` : 'There are no pending join requests.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name, action] of [['acceptall','approve'],['rejectall','reject']]) register(name, `${action} all pending group join requests`, async ctx => {
    try { await requireBotAdmin(ctx); const requests = await sock.groupRequestParticipantsList(ctx.chat); const jids = (requests || []).map(r => r.jid).filter(Boolean); if (!jids.length) return ctx.reply('There are no pending join requests.'); const results = await sock.groupRequestParticipantsUpdate(ctx.chat, jids, action); const successful = results.filter(r => r.status === '200').length; return ctx.reply(`${action === 'approve' ? 'Approved' : 'Rejected'} ${successful} of ${jids.length} join requests.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  const warningTarget = ctx => ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null);
  register('warn', 'Issue a warning to a group member', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = warningTarget(ctx); if (!target) return ctx.reply(`Reply to a member or use ${runtime.prefix}warn 2637XXXXXXXX [reason]`); const c = await readPolicy(ctx); const warnings = { ...(c.warnings || {}) }; const count = (Number(warnings[target]) || 0) + 1; warnings[target] = count; const limit = Math.max(1, Math.min(Number(c.warn_limit) || 3, 10)); if (count >= limit) { await sock.groupParticipantsUpdate(ctx.chat, [target], 'remove'); delete warnings[target]; } await moderation.set(ctx.chat, 'warnings', warnings); return ctx.reply(count >= limit ? `@${target.split('@')[0]} reached ${limit} warnings and was removed.` : `Warning ${count}/${limit} issued to @${target.split('@')[0]}. ${ctx.args.slice(1).join(' ')}` , { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('unwarn', 'Remove one warning from a group member', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const target = warningTarget(ctx); if (!target) return ctx.reply(`Usage: ${runtime.prefix}unwarn 2637XXXXXXXX`); const c = await readPolicy(ctx); const warnings = { ...(c.warnings || {}) }; warnings[target] = Math.max(0, (Number(warnings[target]) || 0) - 1); if (!warnings[target]) delete warnings[target]; await moderation.set(ctx.chat, 'warnings', warnings); return ctx.reply(`Warning count updated for @${target.split('@')[0]}.`, { mentions: [target] }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('warnlist', 'Show group member warning counts', async ctx => { const c = await readPolicy(ctx); const entries = Object.entries(c.warnings || {}).filter(([,count]) => Number(count) > 0); return ctx.reply(entries.length ? `WARNING LIST\n${entries.map(([jid,count])=>`• @${jid.split('@')[0]} — ${count}`).join('\n')}` : 'No active warnings.', { mentions: entries.map(([jid])=>jid) }); }, { groupOnly: true });
  register('setwarn', 'Set the warning threshold before removal', async ctx => { try { await requireGroupAdminAndBot(ctx); const limit = Number(ctx.args[0]); if (!Number.isInteger(limit) || limit < 1 || limit > 10) return ctx.reply(`Usage: ${runtime.prefix}setwarn 3 (1-10)`); await moderation.set(ctx.chat, 'warn_limit', limit); return ctx.reply(`Warning threshold set to ${limit}.`); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('resetwarn', 'Clear all group warning counts', async ctx => { try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'warnings', {}); return ctx.reply('All group warnings have been cleared.'); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  for (const [name,key] of [['setwelcome','welcome_text'],['groupwelcomeedit','welcome_text'],['setgoodbye','goodbye_text'],['groupgoodbyeedit','goodbye_text']]) register(name, `Set the group ${key === 'welcome_text' ? 'welcome' : 'goodbye'} message`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const text = ctx.args.join(' ').trim(); if (!text || text.length > 500) return ctx.reply(`Usage: ${runtime.prefix}${name} Welcome {user} to {group}! (max 500 characters)`); await moderation.set(ctx.chat, key, text); return ctx.reply(`${key === 'welcome_text' ? 'Welcome' : 'Goodbye'} message saved. Use {user} and {group} placeholders.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name,key] of [['autowelcome','autowelcome'],['autogoodbye','autogoodbye']]) register(name, `Enable or disable automatic ${key === 'autowelcome' ? 'welcome' : 'goodbye'} messages`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value = String(ctx.args[0] || 'status').toLowerCase(); const c = await readPolicy(ctx); if (value === 'status') return ctx.reply(`${name}: ${c[key]?.enabled ? 'ON' : 'OFF'}`); if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off`); await moderation.set(ctx.chat, key, { enabled: value === 'on' }); return ctx.reply(`${name} is ${value.toUpperCase()}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name,key] of [['welcome','welcome_text'],['goodbye','goodbye_text']]) register(name, `Preview the group ${name} message`, async ctx => { const c = await readPolicy(ctx); return ctx.reply(c[key] || `No ${name} message has been configured.`); }, { groupOnly: true });
  register('groupinvitesettings', 'Configure group join approval mode', async ctx => { try { await requireBotAdmin(ctx); const value = String(ctx.args[0] || 'status').toLowerCase(); const meta = await groupMeta(ctx); if (value === 'status') return ctx.reply(`Join approval: ${meta.joinApprovalMode ? 'ON' : 'OFF'}`); if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}groupinvitesettings on|off`); await sock.groupJoinApprovalMode(ctx.chat, value); return ctx.reply(`Group join approval is ${value.toUpperCase()}.`); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('groupnotice', 'Send an administrator group notice', async ctx => { try { await requireGroupAdminAndBot(ctx); const text = ctx.args.join(' ').trim(); if (!text || text.length > 1000) return ctx.reply(`Usage: ${runtime.prefix}groupnotice your announcement`); return sock.sendMessage(ctx.chat, { text: `📢 GROUP NOTICE\n${text}` }); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('groupreminder', 'Send a group reminder message now', async ctx => { try { await requireGroupAdminAndBot(ctx); const text = ctx.args.join(' ').trim(); if (!text || text.length > 1000) return ctx.reply(`Usage: ${runtime.prefix}groupreminder reminder text`); return sock.sendMessage(ctx.chat, { text: `REMINDER\n${text}` }); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });

  // Durable group moderation controls. Every policy is scoped to this paired
  // WhatsApp account and group, and remains OFF until an administrator enables it.
  const requireGroupAdminAndBot = async ctx => {
    if (!ctx.isGroup) throw new Error('This command only works in groups.');
    const meta = await requireBotAdmin(ctx);
    const senderIds = [ctx.sender, ctx.senderAlt].filter(Boolean);
    const senderNumber = String(ctx.sender || '').split('@')[0].split(':')[0];
    const sender = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => senderIds.some(candidate => sameJid(id, candidate))) || String(p.id || '').split('@')[0].split(':')[0] === senderNumber);
    if (!sender?.admin && !sender?.isAdmin && !runtime.isOwner(ctx.sender)) throw new Error('Only group administrators can change moderation settings.');
    return meta;
  };
  const readPolicy = async ctx => moderation.settings(ctx.chat, true);
  const setPolicyFlag = async (ctx, key, enabled, extra = {}) => {
    await requireGroupAdminAndBot(ctx);
    const current = await readPolicy(ctx);
    await moderation.set(ctx.chat, key, { ...(current[key] || {}), ...extra, enabled });
  };
  register('antilink', 'Configure persistent group link protection: on/off/status/allow', async ctx => {
    try {
      await requireGroupAdminAndBot(ctx);
      const [action, option] = ctx.args.map(v => String(v).toLowerCase());
      const current = await readPolicy(ctx);
      const config = current.antilink || { enabled: false, action: 'delete', allowDomains: [] };
      if (!action || action === 'status') return ctx.reply(`Anti-link: ${config.enabled ? 'ON' : 'OFF'}\nAction: ${config.action || 'delete'}\nAllowed domains: ${(config.allowDomains || []).join(', ') || 'None'}`);
      if (action === 'off') { await moderation.set(ctx.chat, 'antilink', { ...config, enabled: false }); return ctx.reply('Anti-link protection is OFF.'); }
      if (action === 'allow' || action === 'whitelist') {
        const raw = ctx.args[1] || ''; let host;
        try { host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase(); } catch {}
        if (!host || host.length > 253) return ctx.reply(`Usage: ${runtime.prefix}antilink allow example.com`);
        const allowDomains = [...new Set([...(config.allowDomains || []), host])].slice(-100);
        await moderation.set(ctx.chat, 'antilink', { ...config, allowDomains });
        return ctx.reply(`Allowed domain added: ${host}`);
      }
      if (action === 'on') {
        const selected = option || 'delete';
        if (!['delete','warn','kick','mute'].includes(selected)) return ctx.reply(`Choose an action: delete, warn, kick or mute.\nExample: ${runtime.prefix}antilink on delete`);
        await moderation.set(ctx.chat, 'antilink', { ...config, enabled: true, action: selected });
        return ctx.reply(`Anti-link protection is ON. Action: ${selected.toUpperCase()}.`);
      }
      return ctx.reply(`Usage: ${runtime.prefix}antilink on delete|warn|kick|mute, off, status, or allow domain`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('antilinkmute', 'Enable anti-link protection with virtual mute action', async ctx => {
    try {
      const value = String(ctx.args[0] || 'on').toLowerCase();
      if (value === 'status') { const c = (await readPolicy(ctx)).antilink || {}; return ctx.reply(`Anti-link mute: ${c.enabled && c.action === 'mute' ? 'ON' : 'OFF'}`); }
      if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antilinkmute on|off`);
      const current = (await readPolicy(ctx)).antilink || { allowDomains: [] };
      await setPolicyFlag(ctx, 'antilink', value === 'on', { ...current, action: 'mute' });
      return ctx.reply(`Anti-link mute is ${value.toUpperCase()}. Users who post links will be virtually muted until an admin unmutes them.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('linkstatus', 'Show current anti-link settings', async ctx => {
    const c = (await readPolicy(ctx)).antilink || {};
    return ctx.reply(`Anti-link: ${c.enabled ? 'ON' : 'OFF'}\nAction: ${c.action || 'delete'}\nAllowed domains: ${(c.allowDomains || []).join(', ') || 'None'}`);
  }, { groupOnly: true });
  for (const name of ['linkallow','linkwhitelist']) register(name, 'Allow a domain through anti-link protection', async ctx => {
    const domain = ctx.args[0]; if (!domain) return ctx.reply(`Usage: ${runtime.prefix}${name} example.com`);
    const current = (await readPolicy(ctx)).antilink || { enabled: false, action: 'delete', allowDomains: [] };
    try { const host = new URL(domain.includes('://') ? domain : `https://${domain}`).hostname.toLowerCase(); await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'antilink', { ...current, allowDomains: [...new Set([...(current.allowDomains || []), host])].slice(-100) }); return ctx.reply(`Allowed domain: ${host}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('linkreset', 'Reset anti-link protection settings', async ctx => {
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'antilink', { enabled: false, action: 'delete', allowDomains: [] }); return ctx.reply('Anti-link settings reset and disabled.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const name of ['antiflood','antispam']) register(name, `Configure persistent ${name} protection`, async ctx => {
    try {
      const action = String(ctx.args[0] || 'status').toLowerCase();
      const current = await readPolicy(ctx); const config = current[name] || { enabled: false, action: 'mute', limit: name === 'antiflood' ? 6 : 4 };
      if (action === 'status') return ctx.reply(`${name}: ${config.enabled ? 'ON' : 'OFF'}\nLimit: ${config.limit || 'default'} messages per 8 seconds\nAction: ${config.action || 'mute'}`);
      if (!['on','off'].includes(action)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off`);
      await setPolicyFlag(ctx, name, action === 'on', { ...config, action: 'mute' });
      return ctx.reply(`${name} protection is ${action.toUpperCase()}. Rapid senders are virtually muted and their messages are removed while the bot is an admin.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name, key] of [['antisticker','antisticker'],['antivideo','antivideo'],['antitag','antitag']]) register(name, `Enable or disable ${name} protection`, async ctx => {
    try {
      const value = String(ctx.args[0] || 'status').toLowerCase(); const current = await readPolicy(ctx); const config = current[key] || { enabled: false };
      if (value === 'status') return ctx.reply(`${name}: ${config.enabled ? 'ON' : 'OFF'}${key === 'antitag' ? `\nMention limit: ${config.limit || 5}` : ''}`);
      if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off`);
      const actionArg = key === 'antitag' ? ctx.args[2] : ctx.args[1];
      const extra = { ...(key === 'antitag' ? { limit: Math.max(2, Math.min(Number(ctx.args[1]) || 5, 20)) } : {}), ...( ['delete','mute','warn'].includes(String(actionArg || '').toLowerCase()) ? { action: String(actionArg).toLowerCase() } : {}) };
      await setPolicyFlag(ctx, key, value === 'on', extra);
      return ctx.reply(`${name} protection is ${value.toUpperCase()}.`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name, add] of [['muteuser',true],['mute',true],['unmuteuser',false],['unmute',false]]) register(name, `${add ? 'Virtually mute' : 'Unmute'} a group member`, async ctx => {
    try {
      await requireGroupAdminAndBot(ctx);
      const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null);
      if (!target) return ctx.reply(`Reply to a member or use ${runtime.prefix}${name} 2637XXXXXXXX`);
      const current = await readPolicy(ctx); const muted = new Set(Array.isArray(current.muted_users) ? current.muted_users : []); const timed = { ...(current.muted_until || {}) };
      if (add) muted.add(target); else { muted.delete(target); delete timed[target]; }
      await moderation.set(ctx.chat, 'muted_users', [...muted].slice(-500));
      await moderation.set(ctx.chat, 'muted_until', timed);
      return ctx.reply(add ? `@${target.split('@')[0]} is now virtually muted. Their messages will be deleted while the bot is a group admin.` : `@${target.split('@')[0]} has been unmuted.`, { mentions: [target] });
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('mutelist', 'List virtually muted group members', async ctx => {
    const users = (await readPolicy(ctx)).muted_users || [];
    return ctx.reply(users.length ? `VIRTUALLY MUTED MEMBERS\n${users.map(jid => `• @${jid.split('@')[0]}`).join('\n')}` : 'No members are virtually muted.', { mentions: users });
  }, { groupOnly: true });
  register('muteclear', 'Clear all virtual mutes in this group', async ctx => {
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'muted_users', []); return ctx.reply('All virtual mutes have been cleared.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('mutetime', 'Virtually mute a group member for a set duration', async ctx => {
    try {
      await requireGroupAdminAndBot(ctx); const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null);
      const durationToken = ctx.mentioned[0] || ctx.quotedSender ? ctx.args[0] : ctx.args[1]; const delay = parseReminderDelay(durationToken);
      if (!target || !delay) return ctx.reply(`Usage: ${runtime.prefix}mutetime @member 10m (30 seconds to 30 days)`);
      const current = await readPolicy(ctx); const timed = { ...(current.muted_until || {}) }; timed[target] = Date.now() + delay;
      await moderation.set(ctx.chat, 'muted_until', timed); return ctx.reply(`@${target.split('@')[0]} virtually muted for ${durationToken}.`, { mentions: [target] });
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('mutecheck', 'Check whether a group member is muted', async ctx => {
    const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null); if (!target) return ctx.reply(`Usage: ${runtime.prefix}mutecheck @member`);
    const c = await readPolicy(ctx); const until = Number(c.muted_until?.[target] || 0); const permanent = (c.muted_users || []).includes(target);
    return ctx.reply(permanent ? 'This member is virtually muted indefinitely.' : until > Date.now() ? `This member is virtually muted until ${new Date(until).toLocaleString()}.` : 'This member is not muted.', { mentions: [target] });
  }, { groupOnly: true });
  register('mutemode', 'Choose virtual member mute or group-wide admin-only mode', async ctx => {
    const mode = String(ctx.args[0] || 'status').toLowerCase(); const c = await readPolicy(ctx);
    if (mode === 'status') return ctx.reply(`Mute mode: ${c.mute_mode || 'virtual'}`);
    if (!['virtual','group'].includes(mode)) return ctx.reply(`Usage: ${runtime.prefix}mutemode virtual|group`);
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'mute_mode', mode); await sock.groupSettingUpdate(ctx.chat, mode === 'group' ? 'announcement' : 'not_announcement'); return ctx.reply(`Mute mode set to ${mode}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('muteaction', 'Set the action applied to virtually muted members', async ctx => {
    const action = String(ctx.args[0] || '').toLowerCase(); if (!['delete','warn','kick'].includes(action)) return ctx.reply(`Usage: ${runtime.prefix}muteaction delete|warn|kick`);
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'mute_action', action); return ctx.reply(`Virtual mute action set to ${action}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('mutestatus', 'Show current mute centre settings', async ctx => commands.get('mutecentre').handler(ctx), { groupOnly: true });
  register('mutequeue', 'Show indefinite and timed virtual mutes', async ctx => {
    const c = await readPolicy(ctx); const permanent = c.muted_users || []; const timed = Object.entries(c.muted_until || {}).filter(([,until])=>Number(until)>Date.now());
    const rows = [...permanent.map(jid=>`• @${jid.split('@')[0]} — indefinite`), ...timed.map(([jid,until])=>`• @${jid.split('@')[0]} — until ${new Date(Number(until)).toLocaleString()}`)];
    return ctx.reply(rows.length ? `MUTE QUEUE\n${rows.join('\n')}` : 'Mute queue is empty.', { mentions: [...permanent, ...timed.map(([jid])=>jid)] });
  }, { groupOnly: true });

  register('mutecentre', 'Show group mute and moderation status', async ctx => {
    const c = await readPolicy(ctx); const muted = c.muted_users || [];
    return ctx.reply(`MUTE CENTRE\nVirtually muted members: ${muted.length}\nAnti-link: ${c.antilink?.enabled ? 'ON' : 'OFF'}\nAnti-flood: ${c.antiflood?.enabled ? 'ON' : 'OFF'}\nAnti-spam: ${c.antispam?.enabled ? 'ON' : 'OFF'}\nAnti-sticker: ${c.antisticker?.enabled ? 'ON' : 'OFF'}\nAnti-video: ${c.antivideo?.enabled ? 'ON' : 'OFF'}`);
  }, { groupOnly: true });
  for (const [name, setting] of [['mutegroup','announcement'],['muteall','announcement'],['unmutegroup','not_announcement']]) register(name, `${name} group messaging`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); await sock.groupSettingUpdate(ctx.chat, setting); return ctx.reply(setting === 'announcement' ? 'Group messaging is now limited to administrators.' : 'Group messaging is open to all members.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });

  register('linkhistory', 'Show recent blocked-link detections in this group', async ctx => {
    const c = await readPolicy(ctx); const history = c.link_history || [];
    return ctx.reply(history.length ? `LINK HISTORY\n${history.slice(-20).reverse().map(row=>`• ${row.sender?.split('@')[0] || 'Unknown'} — ${row.url} — ${row.action} — ${new Date(row.at).toLocaleString()}`).join('\n')}` : 'No blocked links recorded.');
  }, { groupOnly: true });
  register('linkpreview', 'Fetch a safe public link title and description', async ctx => {
    let url; try { url = new URL(ctx.args[0]); } catch { return ctx.reply(`Usage: ${runtime.prefix}linkpreview https://example.com`); }
    if (!validImageUrl(url.toString())) return ctx.reply('Only public HTTPS URLs are supported.');
    try { const baileys = await import('@whiskeysockets/baileys'); const info = await baileys.getUrlInfo(url.toString()); return ctx.reply(`${info.title || url.hostname}\n${info.description || 'No description available.'}\n${url.toString()}`); }
    catch { return ctx.reply('Could not safely retrieve a preview for that public URL.'); }
  });

  const advancedTextFilters = [
    ['antiobfuscation', text => /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/u.test(text)],
    ['antiinvisible', text => /[\u200B-\u200F\u2060\uFEFF]/u.test(text)],
    ['antipayload', text => text.length > 3500 || (text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) || []).length > 10],
    ['antispread', text => /https?:\/\//i.test(text) && /forwarded/i.test(text)]
  ];
  for (const [name] of advancedTextFilters) register(name, `Enable ${name} group message detection`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx))[name]||{enabled:false,action:'delete'}; if(value==='status') return ctx.reply(`${name}: ${current.enabled?'ON':'OFF'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off`); await moderation.set(ctx.chat,name,{...current,enabled:value==='on'}); return ctx.reply(`${name} ${value.toUpperCase()}.`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });
  register('antifakeadmin', 'Alert when a group member is promoted to administrator', async ctx => { try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); if(value==='status') return ctx.reply(`Anti-fake-admin alert: ${(await readPolicy(ctx)).antifakeadmin?.enabled?'ON':'OFF'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antifakeadmin on|off`); await moderation.set(ctx.chat,'antifakeadmin',{enabled:value==='on'}); return ctx.reply(`Anti-fake-admin alert ${value.toUpperCase()}. It alerts on promotions; it does not automatically demote anyone.`); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  for (const [alias,base] of [['antibot','antispam'],['antibruteforce','antiflood'],['antibulk','antiflood'],['antigroupabuse','antispam'],['antisuspicious','antiscam'],['antimoderation','antiscam'],['antimalicious','antiscam'],['antieditspam','antiedit'],['antibypass','antilink'],['antileave','antileaveflood']]) register(alias, `Alias for ${base} protection`, async ctx => commands.get(base).handler(ctx), { groupOnly:true, adminOnly:true });

  register('antifake', 'Detect profile-name impersonation patterns in group messages', async ctx => { try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antifake||{enabled:false,action:'warn'}; if(value==='status') return ctx.reply(`Anti-fake name heuristic: ${current.enabled?'ON':'OFF'}\nAction: ${current.action||'warn'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antifake on|off [warn|delete|kick]`); const action=['warn','delete','kick'].includes(String(ctx.args[1]||'').toLowerCase())?String(ctx.args[1]).toLowerCase():current.action||'warn'; await moderation.set(ctx.chat,'antifake',{enabled:value==='on',action}); return ctx.reply(`Anti-fake name heuristic ${value.toUpperCase()} (${action}). It checks impersonation keywords only and is not identity verification.`); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  for (const alias of ['antiimpersonation','antiaccountclone','antiunknown','antiunknownsender']) register(alias,'Alias for anti-fake name heuristic',async ctx=>commands.get('antifake').handler(ctx),{groupOnly:true,adminOnly:true});
  register('antiabuse','Enable or disable combined anti-spam and anti-scam text protection',async ctx=>{const value=String(ctx.args[0]||'status').toLowerCase();if(value==='status'){const c=await readPolicy(ctx);return ctx.reply(`Anti-abuse: ${c.antispam?.enabled&&c.antiscam?.enabled?'ON':'OFF'}`);}if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}antiabuse on|off`);try{await requireGroupAdminAndBot(ctx);const c=await readPolicy(ctx);await moderation.set(ctx.chat,'antispam',{...(c.antispam||{}),enabled:value==='on'});await moderation.set(ctx.chat,'antiscam',{...(c.antiscam||{}),enabled:value==='on'});return ctx.reply(`Combined anti-abuse protection ${value.toUpperCase()}.`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('antirepeatedmedia','Detect repeated image/video/audio/document media in a group',async ctx=>{try{await requireGroupAdminAndBot(ctx);const value=String(ctx.args[0]||'status').toLowerCase();const current=(await readPolicy(ctx)).antirepeatedmedia||{enabled:false};if(value==='status')return ctx.reply(`Repeated media detection: ${current.enabled?'ON':'OFF'}`);if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}antirepeatedmedia on|off`);await moderation.set(ctx.chat,'antirepeatedmedia',{enabled:value==='on'});return ctx.reply(`Repeated media detection ${value.toUpperCase()}.`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('antiprofile','Alert the owner when a saved contact display name changes',async ctx=>{const value=String(ctx.args[0]||'status').toLowerCase();if(value==='status')return ctx.reply(`Contact profile-name alerts: ${runtime.settings.antiprofile?'ON':'OFF'}`);if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}antiprofile on|off`);await runtime.setSetting?.('antiprofile',value==='on');return ctx.reply(`Contact profile-name alerts ${value.toUpperCase()}.`);},{ownerOnly:true});
  register('antimetadata','Alert when group subject or description changes',async ctx=>{try{await requireGroupAdminAndBot(ctx);const value=String(ctx.args[0]||'status').toLowerCase();const current=(await readPolicy(ctx)).antimetadata||{enabled:false};if(value==='status')return ctx.reply(`Group metadata alerts: ${current.enabled?'ON':'OFF'}`);if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}antimetadata on|off`);await moderation.set(ctx.chat,'antimetadata',{enabled:value==='on'});return ctx.reply(`Group metadata alerts ${value.toUpperCase()}. They notify on subject/description changes but cannot identify the editor.`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('antiduplicatemsg','Alias for anti-spam duplicate-message detection',async ctx=>commands.get('antispam').handler(ctx),{groupOnly:true,adminOnly:true});
  register('autoblock','Alias for automatic direct-message blocking protection',async ctx=>commands.get('antidmb').handler(ctx),{ownerOnly:true});

  register('antiscam', 'Enable heuristic scam-text detection in this group', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antiscam||{enabled:false,action:'warn'}; if(value==='status') return ctx.reply(`Anti-scam: ${current.enabled?'ON':'OFF'}\nAction: ${current.action||'warn'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antiscam on|off [warn|delete|kick|mute]`); const action=['warn','delete','kick','mute'].includes(String(ctx.args[1]||'').toLowerCase())?String(ctx.args[1]).toLowerCase():current.action||'warn'; await moderation.set(ctx.chat,'antiscam',{...current,enabled:value==='on',action}); return ctx.reply(`Anti-scam is ${value.toUpperCase()} (${action}). This is a text heuristic, not a guaranteed scam classifier.`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });
  register('antiraid', 'Detect bursts of new group members', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antiraid||{enabled:false,limit:5,action:'warn'}; if(value==='status') return ctx.reply(`Anti-raid: ${current.enabled?'ON':'OFF'}\nThreshold: ${current.limit||5} joins in 30 seconds\nAction: ${current.action||'warn'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antiraid on|off [warn|kick|lock]`); const action=['warn','kick','lock'].includes(String(ctx.args[1]||'').toLowerCase())?String(ctx.args[1]).toLowerCase():current.action||'warn'; await moderation.set(ctx.chat,'antiraid',{...current,enabled:value==='on',action}); return ctx.reply(`Anti-raid is ${value.toUpperCase()} (${action}).`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });
  for (const alias of ['antigroupraid','antijoinspam','antijoinflood']) register(alias, 'Alias for anti-raid join-burst detection', async ctx => commands.get('antiraid').handler(ctx), { groupOnly:true, adminOnly:true });
  register('antileaveflood', 'Detect bursts of members leaving a group', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antileaveflood||{enabled:false,limit:5}; if(value==='status') return ctx.reply(`Anti-leave flood: ${current.enabled?'ON':'OFF'}\nThreshold: ${current.limit||5} leaves in 30 seconds`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antileaveflood on|off`); await moderation.set(ctx.chat,'antileaveflood',{...current,enabled:value==='on'}); return ctx.reply(`Anti-leave flood is ${value.toUpperCase()}. It alerts admins; it does not prevent voluntary exits.`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });
  register('antidelete', 'Detect delete-for-everyone events and repost cached text', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antidelete||{enabled:false}; if(value==='status') return ctx.reply(`Anti-delete: ${current.enabled?'ON':'OFF'}\nText recovery: recent in-memory messages only; media is not restored.`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antidelete on|off`); await moderation.set(ctx.chat,'antidelete',{enabled:value==='on'}); return ctx.reply(`Anti-delete detection ${value.toUpperCase()}. It can repost cached text, not restore deleted media.`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });
  register('antideletechat', 'Alias for anti-delete detection', async ctx => commands.get('antidelete').handler(ctx), { groupOnly:true, adminOnly:true });

  register('antiedit', 'Detect edited messages in this group', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const current=(await readPolicy(ctx)).antiedit||{enabled:false,action:'warn'}; if(value==='status') return ctx.reply(`Anti-edit: ${current.enabled?'ON':'OFF'}\nAction: ${current.action||'warn'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antiedit on|off [warn|delete]`); const action=['warn','delete'].includes(String(ctx.args[1]||'').toLowerCase())?String(ctx.args[1]).toLowerCase():current.action||'warn'; await moderation.set(ctx.chat,'antiedit',{...current,enabled:value==='on',action}); return ctx.reply(`Anti-edit detection ${value.toUpperCase()} (${action}).`); }
    catch(error){ return safeReplyError(ctx,error); }
  }, { groupOnly:true, adminOnly:true });

  // Extended anti-link command family, all backed by the same durable policy.
  register('linkmode', 'Turn anti-link filtering on or off', async ctx => {
    const value = String(ctx.args[0] || 'status').toLowerCase(); const c = (await readPolicy(ctx)).antilink || { action: 'delete', allowDomains: [] };
    if (value === 'status') return ctx.reply(`Link filter: ${c.enabled ? 'ON' : 'OFF'}\nAction: ${c.action || 'delete'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}linkmode on|off`);
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'antilink', { ...c, enabled: value === 'on' }); return ctx.reply(`Link filter is ${value.toUpperCase()}.`); } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('linkaction', 'Choose the action for blocked links', async ctx => {
    const action = String(ctx.args[0] || '').toLowerCase(); if (!['delete','warn','kick','mute'].includes(action)) return ctx.reply(`Usage: ${runtime.prefix}linkaction delete|warn|kick|mute`);
    try { await requireGroupAdminAndBot(ctx); const c = (await readPolicy(ctx)).antilink || { enabled: true, allowDomains: [] }; await moderation.set(ctx.chat, 'antilink', { ...c, enabled: true, action }); return ctx.reply(`Blocked-link action set to ${action}.`); } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [name, action] of [['linkdelete','delete'],['linkwarn','warn'],['linkkick','kick'],['linkmute','mute']]) register(name, `Enable anti-link protection with ${action} action`, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const c = (await readPolicy(ctx)).antilink || { allowDomains: [] }; await moderation.set(ctx.chat, 'antilink', { ...c, enabled: true, action }); return ctx.reply(`Anti-link is ON with ${action} action.`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('linkblock', 'Add a domain to the anti-link block list', async ctx => {
    const raw = ctx.args[0]; if (!raw) return ctx.reply(`Usage: ${runtime.prefix}linkblock example.com`);
    try { await requireGroupAdminAndBot(ctx); const host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase(); const c = (await readPolicy(ctx)).antilink || { enabled: true, action: 'delete', allowDomains: [] }; await moderation.set(ctx.chat, 'antilink', { ...c, enabled: true, blockedDomains: [...new Set([...(c.blockedDomains || []), host])].slice(-100) }); return ctx.reply(`Blocked domain added: ${host}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('linkblacklist', 'Show blocked domains for this group', async ctx => { const c = (await readPolicy(ctx)).antilink || {}; return ctx.reply((c.blockedDomains || []).length ? `BLOCKED DOMAINS\n${c.blockedDomains.join('\n')}` : 'No explicit blocked domains. Anti-link still blocks domains outside the allow list.'); }, { groupOnly: true });
  register('linkdomain', 'Show anti-link allow and block domain lists', async ctx => { const c = (await readPolicy(ctx)).antilink || {}; return ctx.reply(`Allowed: ${(c.allowDomains || []).join(', ') || 'None'}\nBlocked: ${(c.blockedDomains || []).join(', ') || 'None'}`); }, { groupOnly: true });
  register('linkfilter', 'Enable or disable link filtering', async ctx => { const value = String(ctx.args[0] || 'status').toLowerCase(); const c = (await readPolicy(ctx)).antilink || { action: 'delete', allowDomains: [] }; if (value === 'status') return ctx.reply(`Link filtering: ${c.enabled ? 'ON' : 'OFF'}`); if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}linkfilter on|off`); try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'antilink', { ...c, enabled: value === 'on' }); return ctx.reply(`Link filtering ${value.toUpperCase()}.`); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('linkprotection', 'Show anti-link protection status', async ctx => { const c = (await readPolicy(ctx)).antilink || {}; return ctx.reply(`Anti-link: ${c.enabled ? 'ON' : 'OFF'}\nAction: ${c.action || 'delete'}\nAllowed domains: ${(c.allowDomains || []).length}\nBlocked domains: ${(c.blockedDomains || []).length}`); }, { groupOnly: true });
  for (const name of ['linkcheck','linkscan']) register(name, 'Inspect text for URLs and anti-link policy matches', async ctx => {
    const text = ctx.args.join(' ') || messageText(ctx.quotedMessage || {}); const urls = text.match(/https?:\/\/[^\s<>]+/gi) || []; if (!urls.length) return ctx.reply('No HTTP/HTTPS links found in the supplied text.');
    const c = (await readPolicy(ctx)).antilink || {}; const allowed = new Set((c.allowDomains || []).map(v=>String(v).toLowerCase())); const blocked = new Set((c.blockedDomains || []).map(v=>String(v).toLowerCase()));
    const lines = urls.slice(0,10).map(url => { try { const host = new URL(url).hostname.toLowerCase(); const isBlocked = blocked.has(host) || [...blocked].some(d=>host.endsWith(`.${d}`)); const isAllowed = allowed.has(host) || [...allowed].some(d=>host.endsWith(`.${d}`)); return `${host}: ${isBlocked ? 'BLOCKED' : isAllowed ? 'ALLOWED' : c.enabled ? 'BLOCKED BY DEFAULT' : 'NOT FILTERED'}`; } catch { return `${url}: INVALID`; } });
    return ctx.reply(`LINK SCAN\n${lines.join('\n')}`);
  }, { groupOnly: true });

  // Reusable durable content filters; they stay OFF until a group admin enables them.
  const contentFilterCommands = [
    ['antiforward','Block forwarded messages'],['antiviewonce','Block view-once messages'],
    ['antimedia','Block all common media types'],['antidocument','Block documents'],
    ['antiaudio','Block audio messages'],['antiphoto','Block photos'],['antifile','Block documents and audio files']
  ];
  for (const [name, description] of contentFilterCommands) register(name, description, async ctx => {
    try { await requireGroupAdminAndBot(ctx); const value = String(ctx.args[0] || 'status').toLowerCase(); const current = await readPolicy(ctx); const config = current[name] || { enabled: false, action: 'delete' }; if (value === 'status') return ctx.reply(`${name}: ${config.enabled ? 'ON' : 'OFF'}\nAction: ${config.action || 'delete'}`); if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off [delete|mute|warn]`); const action = ['delete','mute','warn'].includes(String(ctx.args[1] || '').toLowerCase()) ? String(ctx.args[1]).toLowerCase() : config.action || 'delete'; await moderation.set(ctx.chat, name, { ...config, enabled: value === 'on', action }); return ctx.reply(`${name} is ${value.toUpperCase()} (${action}).`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  for (const [alias, base] of [['antistickermute','antisticker'],['antimention','antitag'],['antimassmention','antitag'],['antimentionmute','antitag'],['antitagmute','antitag'],['antistickermoderation','antisticker'],['antifloodmute','antiflood'],['antispammute','antispam'],['antirepeat','antispam'],['antiduplicates','antispam']]) register(alias, `Alias for ${base} protection`, async ctx => {
    const args = ctx.args.length ? [...ctx.args] : ['on'];
    if (alias.endsWith('mute') && base === 'antitag') { args.splice(1, 0, '5'); args.push('mute'); }
    else if (alias.endsWith('mute') && base === 'antisticker') args.push('mute');
    ctx.args = args;
    return commands.get(base).handler(ctx);
  }, { groupOnly: true, adminOnly: true });
  register('antibadword', 'Configure blocked words in this group', async ctx => {
    try {
      await requireGroupAdminAndBot(ctx); const [action, ...rest] = ctx.args; const value = String(action || 'status').toLowerCase(); const c = await readPolicy(ctx); const config = c.antibadword || { enabled: false, action: 'delete', words: [] };
      if (value === 'status') return ctx.reply(`Bad-word filter: ${config.enabled ? 'ON' : 'OFF'}\nWords: ${(config.words || []).length}\nAction: ${config.action}`);
      if (value === 'on' || value === 'off') { await moderation.set(ctx.chat, 'antibadword', { ...config, enabled: value === 'on', action: String(rest[0] || config.action || 'delete') }); return ctx.reply(`Bad-word filter ${value.toUpperCase()}.`); }
      if (value === 'add' || value === 'remove') { const word = rest.join(' ').trim().toLowerCase(); if (!word || word.length > 60) return ctx.reply(`Usage: ${runtime.prefix}antibadword ${value} word`); const words = new Set(config.words || []); if (value === 'add') words.add(word); else words.delete(word); await moderation.set(ctx.chat, 'antibadword', { ...config, words: [...words].slice(0,100) }); return ctx.reply(`Blocked word ${value === 'add' ? 'added' : 'removed'}.`); }
      if (value === 'list') return ctx.reply((config.words || []).length ? `BLOCKED WORDS\n${config.words.join('\n')}` : 'No blocked words configured.');
      return ctx.reply(`Usage: ${runtime.prefix}antibadword on|off|add word|remove word|list`);
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });

  // Manual reactions work in chats; automatic reactions use durable per-group settings.
  register('react', 'React to a replied-to message with an emoji', async ctx => {
    const emoji = ctx.args[0] || '💚';
    if (!ctx.quotedKey) return ctx.reply(`Reply to a message, then use ${runtime.prefix}react ❤️`);
    return sock.sendMessage(ctx.chat, { react: { text: emoji, key: ctx.quotedKey } });
  });
  register('unreact', 'Remove the bot account reaction from a replied-to message', async ctx => {
    if (!ctx.quotedKey) return ctx.reply(`Reply to a message, then use ${runtime.prefix}unreact`);
    return sock.sendMessage(ctx.chat, { react: { text: '', key: ctx.quotedKey } });
  });
  const autoReactStatus = async ctx => { if (!ctx.isGroup) return ctx.reply('Automatic reactions are currently configured per group.'); const c = (await readPolicy(ctx)).autoreact || {}; return ctx.reply(`AUTO-REACTION: ${c.enabled ? 'ON' : 'OFF'}\nEmoji: ${c.emoji || '💚'}\nMode: ${c.mode || 'all'}`); };
  const autoReactToggle = async ctx => {
    try {
      await requireGroupAdminAndBot(ctx);
      const value = String(ctx.args[0] || 'on').toLowerCase();
      if (value === 'status') return autoReactStatus(ctx);
      if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}autoreact on|off [emoji]`);
      const current = (await readPolicy(ctx)).autoreact || { emoji: '💚', mode: 'all' };
      await moderation.set(ctx.chat, 'autoreact', { ...current, enabled: value === 'on', ...(ctx.args[1] ? { emoji: ctx.args[1] } : {}) });
      return ctx.reply(`Automatic reactions are ${value.toUpperCase()}.`);
    } catch (error) { return safeReplyError(ctx, error); }
  };
  register('autoreact', 'Enable or disable automatic group reactions', autoReactToggle, { groupOnly: true, adminOnly: true });
  register('autoreactgroup', 'Enable or disable automatic group reactions', autoReactToggle, { groupOnly: true, adminOnly: true });
  register('reactstatus', 'Show automatic reaction settings', autoReactStatus, { groupOnly: true });
  register('autoreactstatus', 'Show automatic reaction settings', autoReactStatus, { groupOnly: true });
  const setAutoReactEmoji = async ctx => {
    try { await requireGroupAdminAndBot(ctx); const emoji = ctx.args[0]; if (!emoji || emoji.length > 16) return ctx.reply(`Usage: ${runtime.prefix}reactemoji 💚`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, mode: 'all' }; await moderation.set(ctx.chat, 'autoreact', { ...current, emoji }); return ctx.reply(`Automatic reaction emoji set to ${emoji}`); }
    catch (error) { return safeReplyError(ctx, error); }
  };
  register('reactemoji', 'Set the automatic reaction emoji', setAutoReactEmoji, { groupOnly: true, adminOnly: true });
  register('autoreactemoji', 'Set the automatic reaction emoji', setAutoReactEmoji, { groupOnly: true, adminOnly: true });
  const setAutoReactMode = async ctx => {
    try { await requireGroupAdminAndBot(ctx); const mode = String(ctx.args[0] || '').toLowerCase(); if (!['all','commands','links'].includes(mode)) return ctx.reply(`Usage: ${runtime.prefix}reactmode all|commands|links`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, emoji: '💚' }; await moderation.set(ctx.chat, 'autoreact', { ...current, mode }); return ctx.reply(`Automatic reaction mode set to ${mode}.`); }
    catch (error) { return safeReplyError(ctx, error); }
  };
  register('reactmode', 'Choose what automatic reactions apply to', setAutoReactMode, { groupOnly: true, adminOnly: true });
  register('autoreactmode', 'Choose what automatic reactions apply to', setAutoReactMode, { groupOnly: true, adminOnly: true });
  const addAutoReactEmoji = async ctx => {
    try { await requireGroupAdminAndBot(ctx); const emoji = ctx.args[0]; if (!emoji || emoji.length > 16) return ctx.reply(`Usage: ${runtime.prefix}reactadd 💚`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, emoji: '💚', mode: 'all' }; const emojis = [...new Set([...(current.emojis || []), emoji])].slice(0,10); await moderation.set(ctx.chat, 'autoreact', { ...current, emojis }); return ctx.reply(`Reaction added. ${emojis.length} emoji(s) in rotation.`); }
    catch (error) { return safeReplyError(ctx,error); }
  };
  register('reactadd', 'Add an emoji to the automatic reaction rotation', addAutoReactEmoji, { groupOnly: true, adminOnly: true });
  register('reactcustom', 'Set a custom automatic reaction emoji', setAutoReactEmoji, { groupOnly: true, adminOnly: true });
  register('setreact', 'Set the default automatic reaction emoji', setAutoReactEmoji, { groupOnly: true, adminOnly: true });
  register('reactset', 'Set the default automatic reaction emoji', setAutoReactEmoji, { groupOnly: true, adminOnly: true });
  register('reactremove', 'Remove an emoji from automatic reaction rotation', async ctx => {
    try { await requireGroupAdminAndBot(ctx); const emoji = ctx.args[0]; if (!emoji) return ctx.reply(`Usage: ${runtime.prefix}reactremove 💚`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, emoji: '💚', mode: 'all' }; const emojis = (current.emojis || []).filter(value=>value !== emoji); await moderation.set(ctx.chat, 'autoreact', { ...current, emojis }); return ctx.reply(`Reaction removed. ${emojis.length} emoji(s) remain in rotation.`); }
    catch (error) { return safeReplyError(ctx,error); }
  }, { groupOnly: true, adminOnly: true });
  const setReactNumber = async (ctx, field, min, max, label) => {
    try { await requireGroupAdminAndBot(ctx); const value = Number(ctx.args[0]); if (!Number.isInteger(value) || value < min || value > max) return ctx.reply(`Usage: ${runtime.prefix}${field === 'delayMs' ? 'reactdelay' : 'reactlimit'} ${min}-${max}`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, emoji: '💚', mode: 'all' }; await moderation.set(ctx.chat, 'autoreact', { ...current, [field]: value }); return ctx.reply(`Automatic reaction ${label} set to ${value}${field === 'delayMs' ? ' ms' : ' per minute'}.`); }
    catch (error) { return safeReplyError(ctx,error); }
  };
  register('reactdelay', 'Set minimum delay between automatic reactions', async ctx => setReactNumber(ctx,'delayMs',0,60_000,'delay'), { groupOnly: true, adminOnly: true });
  register('reactlimit', 'Set automatic reactions per minute limit', async ctx => setReactNumber(ctx,'limitPerMinute',1,60,'limit'), { groupOnly: true, adminOnly: true });
  const setReactTarget = async (ctx, field) => {
    try { await requireGroupAdminAndBot(ctx); const value = String(ctx.args[0] || '').toLowerCase(); if (!['all','commands','links','text','media'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${field === 'filter' ? 'reactfilter' : 'reacttarget'} all|commands|links|text|media`); const current = (await readPolicy(ctx)).autoreact || { enabled: false, emoji: '💚' }; await moderation.set(ctx.chat, 'autoreact', { ...current, [field]: value, ...(field === 'target' ? { mode: value } : {}) }); return ctx.reply(`Automatic reaction ${field} set to ${value}.`); }
    catch (error) { return safeReplyError(ctx,error); }
  };
  register('reacttarget', 'Choose automatic reaction target messages', async ctx => setReactTarget(ctx,'target'), { groupOnly: true, adminOnly: true });
  register('reactfilter', 'Choose automatic reaction content filter', async ctx => setReactTarget(ctx,'filter'), { groupOnly: true, adminOnly: true });
  register('reactcount', 'Show automatic reaction count in this group', async ctx => ctx.reply(`Automatic reactions sent this runtime: ${runtime.reactCounts?.get(ctx.chat) || 0}`), { groupOnly: true });
  register('reactinfo', 'Show detailed automatic reaction configuration', async ctx => { const c = (await readPolicy(ctx)).autoreact || {}; return ctx.reply(`REACTION INFO\nEnabled: ${c.enabled ? 'ON' : 'OFF'}\nDefault: ${c.emoji || '💚'}\nRotation: ${(c.emojis || []).join(' ') || 'None'}\nMode: ${c.mode || c.target || 'all'}\nFilter: ${c.filter || 'all'}\nDelay: ${c.delayMs || 0} ms\nLimit: ${c.limitPerMinute || 30}/minute`); }, { groupOnly: true });
  for (const [alias, base] of [['autoreactdelay','reactdelay'],['autoreactlimit','reactlimit'],['autoreactfilter','reactfilter'],['autoreacttarget','reacttarget']]) register(alias, `Alias for ${base}`, async ctx => commands.get(base).handler(ctx), { groupOnly: true, adminOnly: true });

  const resetAutoReact = async ctx => {
    try { await requireGroupAdminAndBot(ctx); await moderation.set(ctx.chat, 'autoreact', { enabled: false, emoji: '💚', mode: 'all' }); return ctx.reply('Automatic reaction settings reset and disabled.'); }
    catch (error) { return safeReplyError(ctx, error); }
  };
  register('reactreset', 'Reset automatic reaction settings', resetAutoReact, { groupOnly: true, adminOnly: true });
  register('autoreactreset', 'Reset automatic reaction settings', resetAutoReact, { groupOnly: true, adminOnly: true });
  register('reactlist', 'Show the automatic reaction configuration', autoReactStatus, { groupOnly: true });
  register('autoreactlist', 'Show the automatic reaction configuration', autoReactStatus, { groupOnly: true });
  register('reacttoggle', 'Toggle automatic group reactions', async ctx => { const current = (await readPolicy(ctx)).autoreact || {}; ctx.args = [current.enabled ? 'off' : 'on']; return autoReactToggle(ctx); }, { groupOnly: true, adminOnly: true });
  // Reaction Booster is a named preset over the same safe, rate-limited engine.
  register('fboost', 'Enable or disable the rate-limited reaction booster preset', async ctx => autoReactToggle(ctx), { groupOnly:true, adminOnly:true });
  register('fboostset', 'Set reaction booster target mode', async ctx => commands.get('reactmode').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostemoji', 'Set the reaction booster emoji', async ctx => commands.get('reactemoji').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostcount', 'Set the reaction booster per-minute cap', async ctx => commands.get('reactlimit').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostspeed', 'Set the reaction booster minimum delay', async ctx => commands.get('reactdelay').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostdelay', 'Set the reaction booster minimum delay', async ctx => commands.get('reactdelay').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fbooststatus', 'Show reaction booster status', async ctx => autoReactStatus(ctx), { groupOnly:true });
  register('fboostreset', 'Reset reaction booster settings', async ctx => resetAutoReact(ctx), { groupOnly:true, adminOnly:true });
  register('fbooststart', 'Start the reaction booster preset', async ctx => { ctx.args=['on']; return autoReactToggle(ctx); }, { groupOnly:true, adminOnly:true });
  register('fbooststop', 'Stop the reaction booster preset', async ctx => { ctx.args=['off']; return autoReactToggle(ctx); }, { groupOnly:true, adminOnly:true });
  register('fboosttarget', 'Set reaction booster target messages', async ctx => commands.get('reacttarget').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostfilter', 'Set reaction booster content filter', async ctx => commands.get('reactfilter').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboosthistory', 'Show reaction booster activity count', async ctx => commands.get('reactcount').handler(ctx), { groupOnly:true });
  register('fboostinfo', 'Show reaction booster configuration', async ctx => commands.get('reactinfo').handler(ctx), { groupOnly:true });
  register('fboostlist', 'List reaction booster emoji rotation', async ctx => commands.get('reactinfo').handler(ctx), { groupOnly:true });
  register('fboostadd', 'Add an emoji to reaction booster rotation', async ctx => commands.get('reactadd').handler(ctx), { groupOnly:true, adminOnly:true });
  register('fboostremove', 'Remove an emoji from reaction booster rotation', async ctx => commands.get('reactremove').handler(ctx), { groupOnly:true, adminOnly:true });
  for (const [alias,base] of [['boostmode','fboostset'],['boosttarget','fboosttarget'],['boostlimit','fboostcount'],['boostfilter','fboostfilter'],['boosthistory','fboosthistory'],['boostinfo','fboostinfo'],['boostlist','fboostlist'],['boostadd','fboostadd'],['boostremove','fboostremove'],['boosttoggle','fboost']]) register(alias, `Alias for ${base}`, async ctx => commands.get(base).handler(ctx), { groupOnly:true, adminOnly:true });

  // Batch 2: practical group controls, local games and public-data utilities.
  // Every external lookup has a timeout and a bounded response size.
  const fetchJson = async (url, headers = {}) => {
    const response = await fetch(url, { headers: { 'user-agent': 'WANNA-CRY-THANXIEE/20.3.0', ...headers }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
    return response.json();
  };
  const groupMeta = async ctx => {
    if (!ctx.isGroup) throw new Error('This command only works in groups.');
    return sock.groupMetadata(ctx.chat);
  };
  const requireBotAdmin = async ctx => {
    const meta = await groupMeta(ctx);
    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
    const bot = meta.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => botIds.some(candidate => sameJid(id, candidate))));
    if (!bot?.admin && !bot?.isAdmin) throw new Error('Please make the bot a group administrator first.');
    return meta;
  };
  const targetJid = ctx => ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g, '')}@s.whatsapp.net` : null);
  const safeReplyError = async (ctx, error) => {
    runtime.recentErrors.push({ at: new Date().toISOString(), command: ctx.command || 'unknown', chat: ctx.chat, message: String(error?.message || 'Unknown error').slice(0, 500) });
    if (runtime.recentErrors.length > 100) runtime.recentErrors.shift();
    runtime.logger.warn({ err: error, command: ctx.command, chat: ctx.chat }, 'Command handler failed');
    return ctx.reply(error?.message || 'The requested action could not be completed.');
  };

  const shadowEnforcement = installShadowEnforcement({ register, sock, runtime, requireGroupAdminAndBot, requireBotAdmin, safeReplyError });

  register('add', 'Add a member to this group (admin and invite restrictions apply)', async ctx => {
    try {
      if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
      await requireBotAdmin(ctx);
      const number = String(ctx.args[0] || '').replace(/\D/g, '');
      if (number.length < 8 || number.length > 15) return ctx.reply(`Usage: ${runtime.prefix}add 2637XXXXXXXX`);
      const result = await sock.groupParticipantsUpdate(ctx.chat, [`${number}@s.whatsapp.net`], 'add');
      const status = result?.[0]?.status;
      return ctx.reply(status === '200' ? 'Member added successfully.' : status === '403' ? 'WhatsApp requires an invite link for this member.' : 'Group add request submitted. WhatsApp may require an invitation.');
    } catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });

  for (const [name, setting] of [['groupopen','not_announcement'],['groupannouncement','announcement']]) {
    register(name, 'Change who can send messages in the group', async ctx => {
      try { await requireBotAdmin(ctx); await sock.groupSettingUpdate(ctx.chat, setting); return ctx.reply(setting === 'announcement' ? 'Group is now admin-only for messages.' : 'All members can now send messages.'); }
      catch (error) { return safeReplyError(ctx, error); }
    }, { groupOnly: true, adminOnly: true });
  }
  register('lock', 'Restrict group information edits to administrators', async ctx => {
    try { await requireBotAdmin(ctx); await sock.groupSettingUpdate(ctx.chat, 'locked'); return ctx.reply('Group information editing is now restricted to administrators.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('unlock', 'Allow all group members to edit group information', async ctx => {
    try { await requireBotAdmin(ctx); await sock.groupSettingUpdate(ctx.chat, 'unlocked'); return ctx.reply('Group information editing is now open to all members.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('setdesc', 'Set the group description', async ctx => {
    try { await requireBotAdmin(ctx); const desc = ctx.args.join(' ').trim(); if (!desc || desc.length > 2048) return ctx.reply(`Usage: ${runtime.prefix}setdesc your group description (max 2048 characters)`); await sock.groupUpdateDescription(ctx.chat, desc); return ctx.reply('Group description updated.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('setname', 'Change the group subject', async ctx => {
    try { await requireBotAdmin(ctx); const subject = ctx.args.join(' ').trim(); if (!subject || subject.length > 100) return ctx.reply(`Usage: ${runtime.prefix}setname New group name`); await sock.groupUpdateSubject(ctx.chat, subject); return ctx.reply('Group name updated.'); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('resetlink', 'Revoke the current group invite link and generate a new one', async ctx => {
    try { await requireBotAdmin(ctx); await sock.groupRevokeInvite(ctx.chat); const code = await sock.groupInviteCode(ctx.chat); return ctx.reply(`Previous invite link revoked.\nNew link: https://chat.whatsapp.com/${code}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('groupinvitecode', 'Show the current group invite link', async ctx => {
    try { await groupMeta(ctx); const code = await sock.groupInviteCode(ctx.chat); return ctx.reply(`https://chat.whatsapp.com/${code}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true, adminOnly: true });
  register('groupmemberlist', 'List group members with their administrator status', async ctx => {
    try { const meta = await groupMeta(ctx); const lines = meta.participants.slice(0, 100).map((p, i) => `${i + 1}. ${p.admin || p.isAdmin ? '[ADMIN] ' : ''}@${String(p.id).split('@')[0].split(':')[0]}`); return ctx.reply(`GROUP MEMBERS (${meta.participants.length})\n\n${lines.join('\n')}${meta.participants.length > 100 ? '\n… list limited to first 100 members.' : ''}`, { mentions: meta.participants.slice(0, 100).map(p => p.id) }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  register('tagadmins', 'Mention all group administrators', async ctx => {
    try { const meta = await groupMeta(ctx); const admins = meta.participants.filter(p => p.admin || p.isAdmin); if (!admins.length) return ctx.reply('No group administrators were found.'); const note = ctx.args.join(' ').trim() || 'Attention administrators'; return sock.sendMessage(ctx.chat, { text: `${note}\n\n${admins.map(p => `@${p.id.split('@')[0]}`).join(' ')}`, mentions: admins.map(p => p.id) }); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  register('tagme', 'Mention your WhatsApp account', async ctx => ctx.reply(`@${ctx.sender.split('@')[0].split(':')[0]}`, { mentions: [ctx.sender] }));
  register('jid', 'Show the current chat and sender identifiers', async ctx => ctx.reply(`Chat: ${ctx.chat}\nSender: ${ctx.sender}`));
  register('leavegc', 'Make the bot leave the current group', async ctx => {
    if (!ctx.isGroup) return ctx.reply('This command only works in groups.');
    if (!runtime.isOwner(ctx.sender)) return ctx.reply('Only the paired account owner can make the bot leave a group.');
    await ctx.reply('Leaving this group now.'); await sock.groupLeave(ctx.chat);
  }, { groupOnly: true, ownerOnly: true });
  register('block', 'Block a WhatsApp contact (paired account owner only)', async ctx => {
    if (!runtime.isOwner(ctx.sender)) return ctx.reply('Owner-only command.');
    const target = targetJid(ctx); if (!target || !target.endsWith('@s.whatsapp.net')) return ctx.reply(`Usage: ${runtime.prefix}block 2637XXXXXXXX`);
    await sock.updateBlockStatus(target, 'block'); return ctx.reply(`Blocked ${target.split('@')[0]}.`);
  }, { ownerOnly: true });
  register('unblock', 'Unblock a WhatsApp contact (paired account owner only)', async ctx => {
    if (!runtime.isOwner(ctx.sender)) return ctx.reply('Owner-only command.');
    const target = targetJid(ctx); if (!target || !target.endsWith('@s.whatsapp.net')) return ctx.reply(`Usage: ${runtime.prefix}unblock 2637XXXXXXXX`);
    await sock.updateBlockStatus(target, 'unblock'); return ctx.reply(`Unblocked ${target.split('@')[0]}.`);
  }, { ownerOnly: true });
  register('blocklist', 'Show blocked WhatsApp contacts', async ctx => {
    if (!runtime.isOwner(ctx.sender)) return ctx.reply('Owner-only command.');
    const blocked = await sock.fetchBlocklist(); return ctx.reply(blocked?.length ? `BLOCKED CONTACTS\n${blocked.map(jid => `• ${jid.split('@')[0]}`).join('\n')}` : 'Your block list is empty.');
  }, { ownerOnly: true });
  register('getpp', 'Get a contact or group profile photo', async ctx => {
    const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g, '')}@s.whatsapp.net` : ctx.chat);
    try { const url = await sock.profilePictureUrl(target, 'image'); if (!url) return ctx.reply('No profile photo is available.'); return sock.sendMessage(ctx.chat, { image: { url }, caption: `Profile photo: ${target.split('@')[0]}` }, { quoted: ctx.msg }); }
    catch { return ctx.reply('No public profile photo is available for that account.'); }
  });

  const fun = {
    '8ball': ['Yes, definitely.','The signs point to yes.','Ask again later.','Cannot predict that now.','Very doubtful.','It is looking good.'],
    joke: ['Why did the developer go broke? Because they used up all their cache.','Why do programmers prefer dark mode? Because light attracts bugs.','A SQL query walks into a bar and asks: can I join you?'],
    compliment: ['You bring good energy wherever you go.','Your effort deserves recognition.','You have a talent for making things better.'],
    dare: ['Share one thing you are proud of.','Send a kind message to someone.','Tell the group a harmless funny story.'],
    pickupline: ['Are you a keyboard? You are just my type.','Are you Wi-Fi? I feel a strong connection.','You must be a semicolon, because you complete my statement.'],
    riddle: ['What has keys but cannot open locks? A piano.','What gets wetter as it dries? A towel.','What has a face and two hands but no arms or legs? A clock.'],
    quote: ['Great things are done by a series of small things brought together. — Vincent van Gogh','It always seems impossible until it is done. — Nelson Mandela','Well done is better than well said. — Benjamin Franklin'],
    insult: ['Your Wi-Fi signal has more bars than your argument.','You are the human version of a low-battery warning.','Even autocorrect gives up sometimes.'],
    fact: ['Octopuses have three hearts.','A day on Venus is longer than its year.','Honey can remain edible for an exceptionally long time when stored properly.']
  };
  for (const [name, choices] of Object.entries(fun)) register(name, `Get a random ${name} response`, async ctx => {
    const choice = choices[crypto.randomInt(choices.length)];
    return ctx.reply(name === '8ball' ? `🎱 ${choice}` : choice);
  });
  register('coinflip', 'Flip a coin', async ctx => ctx.reply(crypto.randomInt(2) ? 'Heads' : 'Tails'));
  register('dice', 'Roll one or more dice', async ctx => { const count = Number(ctx.args[0] || 1), sides = Number(ctx.args[1] || 6); if (!Number.isInteger(count) || count < 1 || count > 10 || !Number.isInteger(sides) || sides < 2 || sides > 100) return ctx.reply(`Usage: ${runtime.prefix}dice [count 1-10] [sides 2-100]`); const rolls = Array.from({ length: count }, () => crypto.randomInt(1, sides + 1)); return ctx.reply(`Rolls: ${rolls.join(', ')}\nTotal: ${rolls.reduce((a,b)=>a+b,0)}`); });
  register('rps', 'Play rock-paper-scissors', async ctx => { const pick = String(ctx.args[0] || '').toLowerCase(); if (!['rock','paper','scissors'].includes(pick)) return ctx.reply(`Usage: ${runtime.prefix}rps rock|paper|scissors`); const choices = ['rock','paper','scissors']; const bot = choices[crypto.randomInt(3)]; const outcome = pick === bot ? 'Draw.' : ((pick === 'rock' && bot === 'scissors') || (pick === 'paper' && bot === 'rock') || (pick === 'scissors' && bot === 'paper')) ? 'You win.' : 'I win.'; return ctx.reply(`You: ${pick}\nBot: ${bot}\n${outcome}`); });
  register('mathgame', 'Generate a quick arithmetic challenge', async ctx => { const a = crypto.randomInt(2, 30), b = crypto.randomInt(2, 30), op = ['+','-','×'][crypto.randomInt(3)]; const answer = op === '+' ? a+b : op === '-' ? a-b : a*b; runtime.mathChallenges ||= new Map(); runtime.mathChallenges.set(ctx.sender, { answer, at: Date.now() }); return ctx.reply(`Quick challenge: ${a} ${op} ${b} = ?\nReply with ${runtime.prefix}guess [answer]`); });
  register('guess', 'Answer your current math or word challenge', async ctx => {
    const answerText = ctx.args.join(' ').trim();
    const wordItem = runtime.wordChallenges?.get(ctx.sender);
    if (wordItem && Date.now() - wordItem.at <= 5 * 60_000) {
      if (!answerText) return ctx.reply(`Usage: ${runtime.prefix}guess [word]`);
      runtime.wordChallenges.delete(ctx.sender);
      return ctx.reply(answerText.toLowerCase() === wordItem.word ? 'Correct! You solved it.' : `Not quite. The word was ${wordItem.word}.`);
    }
    const trivia = runtime.triviaChallenges?.get(ctx.sender);
    if (trivia && Date.now() - trivia.at <= 5 * 60_000) { runtime.triviaChallenges.delete(ctx.sender); return ctx.reply(answerText.toLowerCase() === trivia.answer ? 'Correct answer!' : `Not quite. Correct answer: ${trivia.answer}.`); }
    const hang = runtime.hangman?.get(ctx.sender);
    if (hang && Date.now() - hang.at <= 5 * 60_000) {
      const guess = answerText.toLowerCase();
      if (guess.length === hang.word.length && guess === hang.word) { runtime.hangman.delete(ctx.sender); return ctx.reply('You solved the word!'); }
      if (guess.length !== 1) return ctx.reply('Guess one letter or the full word.');
      if (!hang.guessed.includes(guess)) hang.guessed.push(guess);
      const display = [...hang.word].map(ch=>hang.guessed.includes(ch)?ch:'_').join(' ');
      if ([...hang.word].every(ch=>hang.guessed.includes(ch))) { runtime.hangman.delete(ctx.sender); return ctx.reply(`You solved it: ${hang.word}!`); }
      return ctx.reply(`HANGMAN
${display}
Guessed: ${hang.guessed.join(', ')}`);
    }
    const item = runtime.mathChallenges?.get(ctx.sender);
    if (!item || Date.now() - item.at > 5 * 60_000) return ctx.reply(`Start a challenge with ${runtime.prefix}mathgame, ${runtime.prefix}wordgame, ${runtime.prefix}trivia or ${runtime.prefix}hangman.`);
    const answer = Number(answerText);
    if (!Number.isFinite(answer)) return ctx.reply(`Usage: ${runtime.prefix}guess [answer]`);
    runtime.mathChallenges.delete(ctx.sender);
    return ctx.reply(answer === item.answer ? 'Correct! Well played.' : `Not quite. The answer was ${item.answer}.`);
  });
  register('wordgame', 'Start a simple word scramble challenge', async ctx => { const words = ['thanxiee','whatsapp','security','developer','database','javascript']; const word = words[crypto.randomInt(words.length)]; const scrambled = [...word].sort(() => crypto.randomInt(2) ? 1 : -1).join(''); runtime.wordChallenges ||= new Map(); runtime.wordChallenges.set(ctx.sender, { word, at: Date.now() }); return ctx.reply(`Unscramble this word: ${scrambled}\nAnswer with ${runtime.prefix}guess [word]`); });

  register('weather', 'Look up current weather by city using Open-Meteo', async ctx => {
    const city = ctx.args.join(' ').trim(); if (!city || city.length > 80) return ctx.reply(`Usage: ${runtime.prefix}weather Harare`);
    try { const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`); const place = geo.results?.[0]; if (!place) return ctx.reply(`I could not find “${city}”.`); const data = await fetchJson(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m&timezone=auto`); const c = data.current; return ctx.reply(`WEATHER — ${place.name}, ${place.country}\nTemperature: ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C)\nHumidity: ${c.relative_humidity_2m}%\nWind: ${c.wind_speed_10m} km/h\nPrecipitation: ${c.precipitation} mm\nWeather code: ${c.weather_code}\nUpdated: ${c.time}`); }
    catch { return ctx.reply('Weather lookup is temporarily unavailable. Please try again.'); }
  });
  register('currency', 'Convert currencies using the Frankfurter public exchange-rate API', async ctx => {
    const [amountRaw, fromRaw, toRaw] = ctx.args; const amount = Number(amountRaw), from = String(fromRaw || '').toUpperCase(), to = String(toRaw || '').toUpperCase();
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12 || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return ctx.reply(`Usage: ${runtime.prefix}currency 10 USD ZAR`);
    try { const data = await fetchJson(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`); const rate = data.rates?.[to]; if (!rate) return ctx.reply('That currency pair is not supported by the rate provider.'); return ctx.reply(`${amount} ${from} = ${(amount * rate).toFixed(2)} ${to}\nRate date: ${data.date}\nSource: Frankfurter`); }
    catch { return ctx.reply('Currency conversion is temporarily unavailable or the currency code is unsupported.'); }
  });
  register('wikipedia', 'Search Wikipedia for a short article summary', async ctx => {
    const query = ctx.args.join(' ').trim(); if (!query || query.length > 100) return ctx.reply(`Usage: ${runtime.prefix}wikipedia search topic`);
    try { const data = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query.replace(/\s+/g,'_'))}`, { accept: 'application/json' }); const extract = String(data.extract || '').slice(0, 2500); return ctx.reply(extract ? `${data.title}\n\n${extract}\n\n${data.content_urls?.desktop?.page || ''}` : 'No summary found.'); }
    catch { return ctx.reply('Wikipedia could not find that page or is temporarily unavailable.'); }
  });
  register('github', 'Look up a public GitHub user or organization', async ctx => {
    const username = String(ctx.args[0] || '').trim(); if (!/^[A-Za-z0-9-]{1,39}$/.test(username)) return ctx.reply(`Usage: ${runtime.prefix}github username`);
    try { const data = await fetchJson(`https://api.github.com/users/${encodeURIComponent(username)}`, { accept: 'application/vnd.github+json' }); return ctx.reply(`${data.name || data.login}\n${data.bio || 'No bio'}\nRepositories: ${data.public_repos}\nFollowers: ${data.followers}\nProfile: ${data.html_url}`); }
    catch { return ctx.reply('GitHub user not found or the service is temporarily unavailable.'); }
  });
  register('anime', 'Search for an anime title using the Jikan public API', async ctx => {
    const query = ctx.args.join(' ').trim(); if (!query || query.length > 80) return ctx.reply(`Usage: ${runtime.prefix}anime title`);
    try { const data = await fetchJson(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=1`); const item = data.data?.[0]; if (!item) return ctx.reply('No anime result found.'); return ctx.reply(`${item.title}\nType: ${item.type || 'Unknown'}\nEpisodes: ${item.episodes ?? 'Unknown'}\nScore: ${item.score ?? 'N/A'}\n${item.url}`); }
    catch { return ctx.reply('Anime search is temporarily unavailable.'); }
  });

  // Optional vision-based explicit-content detection for group images/stickers.
  runtime.hashMedia ||= async message => {
    try { const baileys=await import('@whiskeysockets/baileys'); const buffer=await baileys.downloadMediaMessage(message,'buffer',{}, {logger:runtime.logger}); if(!Buffer.isBuffer(buffer)||buffer.length>12*1024*1024)return null; return crypto.createHash('sha256').update(buffer).digest('hex'); }
    catch(error){ runtime.logger.warn({err:error},'Repeated media hash failed'); return null; }
  };
  runtime.inspectImage ||= async message => {
    if (!isAIConfigured({ vision: true })) return { available: false };
    try {
      runtime.imageModerationRate ||= [];
      const now = Date.now(); runtime.imageModerationRate = runtime.imageModerationRate.filter(ts => now - ts < 60_000);
      if (runtime.imageModerationRate.length >= 10) return { available: false, rateLimited: true };
      runtime.imageModerationRate.push(now);
      let mediaContainer = message.message || {};
      for (let i = 0; i < 5; i++) { const nested=mediaContainer.ephemeralMessage?.message||mediaContainer.viewOnceMessage?.message||mediaContainer.viewOnceMessageV2?.message||mediaContainer.viewOnceMessageV2Extension?.message||mediaContainer.documentWithCaptionMessage?.message; if(!nested)break; mediaContainer=nested; }
      const declaredMedia = mediaContainer.imageMessage || mediaContainer.stickerMessage || {};
      if (Number(declaredMedia.fileLength) > 8 * 1024 * 1024) return { available: false };
      const baileys = await import('@whiskeysockets/baileys');
      const buffer = await baileys.downloadMediaMessage(message, 'buffer', {}, { logger: runtime.logger });
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 8 * 1024 * 1024) return { available: false };
      let container = message.message || {};
      for (let i = 0; i < 5; i++) {
        const nested = container.ephemeralMessage?.message || container.viewOnceMessage?.message || container.viewOnceMessageV2?.message || container.viewOnceMessageV2Extension?.message || container.documentWithCaptionMessage?.message;
        if (!nested) break;
        container = nested;
      }
      const content = container.imageMessage || container.stickerMessage || {};
      const mime = String(content.mimetype || 'image/jpeg').split(';')[0];
      if (!mime.startsWith('image/')) return { available: false };
      const resultAI = await requestAIResponse({ vision: true, model: runtime.settings?.aiVisionModel || undefined, instructions: 'You are a strict image safety classifier. Identify only clearly explicit pornographic sexual imagery or visible genital nudity. Do not flag ordinary swimwear, breastfeeding, medical imagery, non-explicit art, or non-sexual skin exposure. Return only JSON: {"explicit":true|false,"confidence":0-1,"reason":"short"}.', input: [{ role: 'user', content: [{ type: 'input_text', text: 'Classify this image.' }, { type: 'input_image', image_url: `data:${mime};base64,${buffer.toString('base64')}` }] }], maxOutputTokens: 120, signal: AbortSignal.timeout(25_000) });
      const output = String(resultAI.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
      const result = JSON.parse(output);
      return { available: true, explicit: result.explicit === true && Number(result.confidence) >= 0.85, confidence: Number(result.confidence) || 0, reason: String(result.reason || '').slice(0,120) };
    } catch (error) {
      runtime.logger.warn({ err: error, sessionId: runtime.sessionId }, 'Image safety classification failed');
      return { available: false };
    }
  };
  const explicitFilter = async ctx => {
    try {
      await requireGroupAdminAndBot(ctx);
      const value = String(ctx.args[0] || 'status').toLowerCase();
      const current = (await readPolicy(ctx))[ctx.command] || { enabled: false, action: 'kick' };
      if (value === 'status') return ctx.reply(`${ctx.command}: ${current.enabled ? 'ON' : 'OFF'}\nVision API key: ${isAIConfigured({ vision: true }) ? 'Configured' : 'Missing'}\nAction: delete and remove sender when bot is admin`);
      if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${ctx.command} on|off`);
      if (value === 'on' && !isAIConfigured({ vision: true })) return ctx.reply('Image safety detection requires a configured AI vision provider (AI_API_KEY and AI_VISION_MODEL). It has not been enabled.');
      await moderation.set(ctx.chat, ctx.command, { enabled: value === 'on', action: 'kick' });
      return ctx.reply(`${ctx.command} image detection is ${value.toUpperCase()}. It checks images and stickers; videos are not scanned.`);
    } catch (error) { return safeReplyError(ctx,error); }
  };
  register('antiporn', 'Detect explicit sexual images/stickers with optional AI vision moderation', explicitFilter, { groupOnly: true, adminOnly: true });
  register('antinsfw', 'Detect explicit sexual images/stickers with optional AI vision moderation', explicitFilter, { groupOnly: true, adminOnly: true });

  // Anti-DM controls detect spam/link floods in direct chats. WhatsApp does
  // not let a bot delete another user's DM, so blocking is opt-in and OFF by default.
  const dmConfig = () => runtime.settings.antidm || { enabled: false, links: false, flood: false, spam: false, blockOnViolation: false, limit: 8 };
  async function setDmConfig(patch) { const next = { ...dmConfig(), ...patch }; await runtime.setSetting?.('antidm', next); return next; }
  register('antidmb', 'Enable or disable the direct-message protection suite', async ctx => {
    if (ctx.isGroup) return ctx.reply('Use this command in a private chat with the bot.');
    const value = String(ctx.args[0] || 'status').toLowerCase(); const c = dmConfig();
    if (value === 'status') return ctx.reply(`Anti-DM: ${c.enabled ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antidmb on|off`);
    await setDmConfig({ enabled: value === 'on' }); return ctx.reply(`Anti-DM protection is ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  for (const [name, field, label] of [['antidmlink','links','link detection'],['antidmflood','flood','message flood detection'],['antidmspam','spam','repeated-message detection'],['antidmfilter','filter','basic content filter']]) register(name, `Toggle direct-message ${label}`, async ctx => {
    if (ctx.isGroup) return ctx.reply('Use this command in a private chat with the bot.');
    const value = String(ctx.args[0] || 'status').toLowerCase(); const c = dmConfig();
    if (value === 'status') return ctx.reply(`${name}: ${c[field] ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}${name} on|off`);
    await setDmConfig({ enabled: true, [field]: value === 'on' }); return ctx.reply(`${label} is ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  register('antidmlimit', 'Set the direct-message flood threshold', async ctx => {
    if (ctx.isGroup) return ctx.reply('Use this command in a private chat with the bot.');
    const limit = Number(ctx.args[0]); if (!Number.isInteger(limit) || limit < 3 || limit > 60) return ctx.reply(`Usage: ${runtime.prefix}antidmlimit 8 (3-60 messages per 10 seconds)`);
    await setDmConfig({ enabled: true, limit }); return ctx.reply(`Anti-DM limit set to ${limit} messages per 10 seconds.`);
  }, { ownerOnly: true });
  register('antidmblock', 'Enable or disable automatic blocking after a DM violation', async ctx => {
    if (ctx.isGroup) return ctx.reply('Use this command in a private chat with the bot.');
    const value = String(ctx.args[0] || 'status').toLowerCase(); const c = dmConfig();
    if (value === 'status') return ctx.reply(`Auto-block: ${c.blockOnViolation ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}antidmblock on|off`);
    await setDmConfig({ enabled: true, blockOnViolation: value === 'on' }); return ctx.reply(`Automatic blocking is ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  register('antidmstatus', 'Show direct-message protection settings', async ctx => { const c = dmConfig(); return ctx.reply(`ANTI-DM STATUS\nEnabled: ${c.enabled ? 'ON' : 'OFF'}\nLinks: ${c.links ? 'ON' : 'OFF'}\nFlood: ${c.flood ? 'ON' : 'OFF'}\nRepeated messages: ${c.spam ? 'ON' : 'OFF'}\nBasic filter: ${c.filter ? 'ON' : 'OFF'}\nAuto-block: ${c.blockOnViolation ? 'ON' : 'OFF'}\nLimit: ${c.limit || 8}/10 sec`); }, { ownerOnly: true });
  register('antidmreset', 'Reset direct-message protection settings and counters', async ctx => { await setDmConfig({ enabled: false, links: false, flood: false, spam: false, filter: false, blockOnViolation: false, limit: 8 }); runtime.dmWindows.clear(); runtime.dmReports.clear(); return ctx.reply('Anti-DM settings and counters reset.'); }, { ownerOnly: true });
  register('antidmreport', 'Show recent direct-message protection detections', async ctx => { const rows = [...runtime.dmReports.entries()].sort((a,b)=>b[1].at-a[1].at).slice(0,20); return ctx.reply(rows.length ? `ANTI-DM REPORT\n${rows.map(([jid,v])=>`• ${jid.split('@')[0]} — ${v.count} detections (${v.reason})`).join('\n')}` : 'No direct-message violations recorded in this runtime.'); }, { ownerOnly: true });
  async function handleDirectMessage(msg, text) {
    const chat = msg.key.remoteJid;
    if (!chat || chat.endsWith('@g.us') || chat === 'status@broadcast' || msg.key.fromMe || !chat.endsWith('@s.whatsapp.net') && !chat.endsWith('@lid')) return false;
    const afk = runtime.settings?.afk;
    if (afk?.enabled) {
      const last = runtime.afkReplies?.get(chat) || 0;
      if (Date.now() - last > 60_000) {
        runtime.afkReplies ||= new Map(); runtime.afkReplies.set(chat, Date.now());
        await sock.sendMessage(chat, { text: `This account is currently away.${afk.reason ? ` Reason: ${afk.reason}` : ''}` });
      }
    }
    const config = dmConfig(); if (!config.enabled) return false;
    const now = Date.now(); const previous = runtime.dmWindows.get(chat) || [];
    const hash = crypto.createHash('sha256').update(String(text || '').toLowerCase().trim()).digest('hex');
    const recent = previous.filter(item => now - item.at < 10_000); recent.push({ at: now, hash }); runtime.dmWindows.set(chat, recent);
    if (runtime.dmWindows.size > 2000) for (const [jid, entries] of runtime.dmWindows) if (!entries.length || now - entries[entries.length - 1].at > 60_000) runtime.dmWindows.delete(jid);
    let reason = null;
    if (config.links && /https?:\/\//i.test(text || '')) reason = 'link';
    else if (config.flood && recent.length > (Number(config.limit) || 8)) reason = 'flood';
    else if (config.spam && recent.filter(item => item.hash === hash).length >= 3) reason = 'repeat';
    else if (config.filter && /(free money|send your password|verify your account|claim your prize)/i.test(text || '')) reason = 'suspicious text';
    if (!reason) return false;
    const report = runtime.dmReports.get(chat) || { count: 0, reason, at: now };
    report.count += 1; report.reason = reason; report.at = now; runtime.dmReports.set(chat, report);
    if (config.blockOnViolation) {
      try { await sock.updateBlockStatus(chat, 'block'); }
      catch { await sock.sendMessage(chat, { text: 'A direct-message policy violation was detected, but WhatsApp could not block this sender automatically.' }); }
    } else {
      await sock.sendMessage(chat, { text: `Direct-message protection detected ${reason}. This message cannot be deleted from a private chat. Contact the paired account owner if this is a mistake.` });
    }
    return true;
  }

  register('imagine', 'Generate an image from a text prompt using optional OpenAI image generation', async ctx => {
    const prompt=ctx.args.join(' ').trim(); if(!prompt||prompt.length>1000) return ctx.reply(`Usage: ${runtime.prefix}imagine describe your image (max 1000 characters)`);
    if(!process.env.OPENAI_API_KEY) return ctx.reply('Image generation requires OPENAI_API_KEY. The feature is disabled until it is configured.');
    runtime.imageGenerationRate ||= new Map(); const now=Date.now(); const times=(runtime.imageGenerationRate.get(ctx.sender)||[]).filter(ts=>now-ts<60_000); if(times.length>=2) return ctx.reply('Image generation is limited to two requests per minute for this paired account.'); times.push(now); runtime.imageGenerationRate.set(ctx.sender,times);
    try {
      const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{authorization:`Bearer ${process.env.OPENAI_API_KEY}`,'content-type':'application/json'},body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',input:`Generate one image based on this prompt: ${prompt}`,tools:[{type:'image_generation',model:process.env.OPENAI_IMAGE_MODEL||'gpt-image-1',action:'generate'}],safety_identifier:crypto.createHash('sha256').update(String(ctx.sender)).digest('hex')}),signal:AbortSignal.timeout(90_000)});
      const payload=await response.json().catch(()=>({})); if(!response.ok) throw new Error(payload.error?.message||`OpenAI returned HTTP ${response.status}`);
      const result=(payload.output||[]).find(item=>item.type==='image_generation_call')?.result; if(!result) throw new Error('No image was returned by the provider.');
      const buffer=Buffer.from(result,'base64'); if(!buffer.length||buffer.length>20*1024*1024) throw new Error('Generated image is empty or exceeds the send limit.');
      await sock.sendMessage(ctx.chat,{image:buffer,caption:`Generated image\nPrompt: ${prompt.slice(0,300)}`},{quoted:ctx.msg});
      await runtime.storage?.upload?.(runtime.sessionId,`generated/${Date.now()}.png`,buffer,'image/png').catch(error=>runtime.logger.warn({err:error},'Generated image storage failed'));
    } catch(error) { runtime.logger.warn({err:error},'Image generation failed'); return ctx.reply('Image generation is unavailable right now. Check the OpenAI API key, image-model access and API billing.'); }
  }, { ownerOnly:true });

  register('expandurl','Resolve a safe public URL preview and canonical destination',async ctx=>{let url;try{url=new URL(ctx.args[0]);}catch{return ctx.reply(`Usage: ${runtime.prefix}expandurl https://example.com`);}if(!validImageUrl(url.toString()))return ctx.reply('Only public HTTPS URLs are supported.');try{const baileys=await import('@whiskeysockets/baileys');const info=await baileys.getUrlInfo(url.toString());const canonical=info.canonicalUrl||info.url||url.toString();return ctx.reply(`Original: ${url.toString()}\nDestination: ${canonical}\nTitle: ${info.title||'Unavailable'}`);}catch{return ctx.reply('Could not safely resolve this URL.');}});

  // Provider-neutral AI calls use an OpenAI-compatible Responses endpoint.
  async function askAI(ctx, task, input) {
    if (!runtime.settings.aiEnabled) return ctx.reply(`AI is OFF. The paired account owner can enable it with ${runtime.prefix}aiset on.`);
    if (!isAIConfigured()) return ctx.reply('AI is not configured. Add AI_API_KEY and AI_BASE_URL to the bot service environment.');
    const prompt = String(input || '').trim();
    if (!prompt || prompt.length > 6000) return ctx.reply('Please provide text (maximum 6000 characters).');
    const model = runtime.settings?.aiModel || process.env.AI_MODEL || undefined;
    const instructions = String(runtime.settings?.aiPrompt || 'You are THANXIEE, a concise and helpful WhatsApp bot assistant. Keep replies clear and safe.');
    const historyKey = `${ctx.chat}:${ctx.sender}`;
    const now = Date.now();
    const recent = (runtime.aiRateLimits.get(historyKey) || []).filter(time => now - time < 60_000);
    if (recent.length >= 5) return ctx.reply('AI request limit reached. Please wait one minute before asking again.');
    recent.push(now); runtime.aiRateLimits.set(historyKey, recent);
    const history = runtime.aiHistory.get(historyKey) || [];
    const inputItems = [...history, { role: 'user', content: prompt }].slice(-10);
    try {
      const result = await requestAIResponse({ model, instructions: `${instructions}\nTask: ${task}`, input: inputItems, maxOutputTokens: 700, signal: AbortSignal.timeout(25_000) });
      const output = String(result.text || '').trim();
      if (!output) throw new Error('The AI provider returned an empty response.');
      runtime.aiHistory.set(historyKey, [...inputItems, { role: 'assistant', content: output }].slice(-10));
      return ctx.reply(output.slice(0, 3500));
    } catch (error) {
      runtime.logger.warn({ err: error, sessionId: runtime.sessionId }, 'AI request failed');
      return ctx.reply('AI is temporarily unavailable. Check the provider key, model availability and free-tier limits.');
    }
  }
  for (const name of ['ai','ask','chat','gpt']) register(name, 'Ask the optional AI assistant', async ctx => askAI(ctx, 'Answer the user helpfully.', ctx.args.join(' ')));
  register('translate', 'Translate text using the optional AI provider', async ctx => { const text = ctx.args.join(' ').trim(); const match = text.match(/^([a-z]{2}(?:-[a-z]{2})?)\s+([\s\S]+)$/i); if (!match) return ctx.reply(`Usage: ${runtime.prefix}translate es text to translate`); return askAI(ctx, `Translate the following text into language ${match[1]}. Return only the translation.`, match[2]); });
  runtime.aiTranslateText ||= async (text, language) => {
    if (!isAIConfigured()) return null;
    runtime.aiTranslateRate ||= []; const now=Date.now(); runtime.aiTranslateRate=runtime.aiTranslateRate.filter(ts=>now-ts<60_000); if(runtime.aiTranslateRate.length>=6)return null; runtime.aiTranslateRate.push(now);
    const result = await requestAIResponse({ instructions: `Translate the supplied message into ${language}. Return only the translation. Preserve names, links and emojis.`, input: String(text).slice(0,2500), maxOutputTokens: 450, signal: AbortSignal.timeout(20_000) });
    return String(result.text || '').trim() || null;
  };
  register('autotranslate','Automatically translate group messages into a selected language',async ctx=>{if(!ctx.isGroup)return ctx.reply('Use this command in a group.');const value=String(ctx.args[0]||'status').toLowerCase();const current=(await readPolicy(ctx)).autotranslate||{enabled:false,language:'en'};if(value==='status')return ctx.reply(`Auto-translate: ${current.enabled?'ON':'OFF'}\nLanguage: ${current.language||'en'}\nAPI key: ${isAIConfigured()?'Configured':'Missing'}`);if(value==='off'){await moderation.set(ctx.chat,'autotranslate',{enabled:false,language:current.language||'en'});return ctx.reply('Auto-translate disabled.');}if(value==='on'){if(!isAIConfigured())return ctx.reply('Auto-translate requires AI_API_KEY and an available AI provider.');const language=String(ctx.args[1]||current.language||'en').slice(0,24);if(!/^[a-zA-Z-]{2,24}$/.test(language))return ctx.reply('Use a language code such as en, es, fr or pt.');await moderation.set(ctx.chat,'autotranslate',{enabled:true,language});return ctx.reply(`Auto-translate enabled: ${language}. It is limited to six AI translations per minute across this paired account.`);}return ctx.reply(`Usage: ${runtime.prefix}autotranslate on [language-code] | off | status`);},{groupOnly:true,adminOnly:true});
  register('summarize', 'Summarize text using the optional AI provider', async ctx => askAI(ctx, 'Summarize the following text in concise bullet points.', ctx.args.join(' ')));
  register('rewrite', 'Rewrite text using the optional AI provider', async ctx => askAI(ctx, 'Rewrite the following text clearly while preserving its meaning.', ctx.args.join(' ')));
  register('autocorrect', 'Correct spelling and grammar using the optional AI provider', async ctx => askAI(ctx, 'Correct spelling, grammar and punctuation while preserving the original meaning. Return only the corrected text.', ctx.args.join(' ')));
  register('explain', 'Explain a topic using the optional AI provider', async ctx => askAI(ctx, 'Explain this clearly for a general audience with a simple example.', ctx.args.join(' ')));
  register('aiexplain', 'Explain text using the optional AI provider', async ctx => askAI(ctx, 'Explain the following content in plain language.', ctx.args.join(' ')));
  register('detect', 'Classify text using the optional AI provider', async ctx => askAI(ctx, 'Classify the text for language, tone and likely intent. Do not infer protected personal traits.', ctx.args.join(' ')));
  register('aicontent', 'Review text content using the optional AI provider', async ctx => askAI(ctx, 'Review this content for clarity, tone and potentially harmful material. Explain uncertainty.', ctx.args.join(' ')));
  register('aimoderate', 'Assess text for group safety using the optional AI provider', async ctx => askAI(ctx, 'Assess whether this text contains threats, harassment, scams or explicit sexual content. Return a short category and explanation. Do not claim certainty.', ctx.args.join(' ')));
  register('aiset', 'Enable or disable the optional AI assistant for this paired account', async ctx => { const value = String(ctx.args[0] || 'status').toLowerCase(); if (value === 'status') return ctx.reply(`AI: ${runtime.settings.aiEnabled ? 'ON' : 'OFF'}\nAPI key: ${isAIConfigured() ? 'Configured' : 'Missing'}`); if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}aiset on|off`); await runtime.setSetting?.('aiEnabled', value === 'on'); return ctx.reply(`AI is ${value.toUpperCase()}.`); }, { ownerOnly: true });
  register('aimodel', 'Choose an AI model supported by the configured provider', async ctx => { const model = String(ctx.args.join(' ') || '').trim(); const current = runtime.settings.aiModel || process.env.AI_MODEL || 'openrouter/free'; if (!model) return ctx.reply(`Current model: ${current}\nConfigured provider: ${getAIConfig().provider}\nSet a model ID supported by that provider, for example openrouter/free.`); if (!/^[a-zA-Z0-9._:/-]{2,120}$/.test(model)) return ctx.reply('Invalid model ID.'); await runtime.setSetting?.('aiModel', model); return ctx.reply(`AI model set to ${model}. Confirm that the configured provider offers this model.`); }, { ownerOnly: true });
  register('aistatus', 'Show AI provider configuration status', async ctx => ctx.reply(`AI enabled: ${runtime.settings.aiEnabled ? 'Yes' : 'No'}\nProvider: ${getAIConfig().provider}\nAPI key configured: ${isAIConfigured() ? 'Yes' : 'No'}\nText model: ${runtime.settings.aiModel || process.env.AI_MODEL || 'openrouter/free'}\nVision moderation: ${isAIConfigured({ vision: true }) ? 'Configured' : 'Disabled (opt-in)'}`));
  register('aiprompt', 'Set a custom AI assistant instruction', async ctx => { const prompt = ctx.args.join(' ').trim(); if (!prompt || prompt.length > 500) return ctx.reply(`Usage: ${runtime.prefix}aiprompt your instruction (max 500 characters)`); await runtime.setSetting?.('aiPrompt', prompt); return ctx.reply('AI instruction saved for this paired account.'); }, { ownerOnly: true });
  register('aiclear', 'Clear the in-memory AI conversation cache', async ctx => { runtime.aiHistory?.clear(); return ctx.reply('AI conversation cache cleared.'); }, { ownerOnly: true });
  register('aireset', 'Reset custom AI instructions and model settings', async ctx => { await runtime.setSetting?.('aiPrompt', null); await runtime.setSetting?.('aiModel', null); await runtime.setSetting?.('aiEnabled', false); runtime.aiHistory?.clear(); return ctx.reply('AI settings reset. AI is now OFF.'); }, { ownerOnly: true });
  register('aiguard', 'Show the optional AI moderation configuration', async ctx => ctx.reply(`AI text and vision moderation use the configured provider. Vision is used only when an image moderation rule is enabled. Provider: ${getAIConfig().provider}; key: ${isAIConfigured() ? 'Configured' : 'Missing'}.`));

  // Paired-account preferences persist in Supabase and are restored on reconnect.
  const onOff = value => ['on','true','yes','1'].includes(String(value || '').toLowerCase());
  register('autoread', 'Automatically mark incoming messages as read', async ctx => {
    const value = String(ctx.args[0] || 'status').toLowerCase();
    if (value === 'status') return ctx.reply(`Auto-read: ${runtime.settings.autoread ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}autoread on|off`);
    await runtime.setSetting?.('autoread', value === 'on'); return ctx.reply(`Auto-read is ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  register('autotyping', 'Show typing presence while the bot handles commands', async ctx => {
    const value = String(ctx.args[0] || 'status').toLowerCase();
    if (value === 'status') return ctx.reply(`Auto-typing: ${runtime.settings.autotyping ? 'ON' : 'OFF'}`);
    if (!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}autotyping on|off`);
    await runtime.setSetting?.('autotyping', value === 'on'); return ctx.reply(`Auto-typing is ${value.toUpperCase()}.`);
  }, { ownerOnly: true });
  register('autoreply', 'Configure a persistent automatic reply for incoming messages', async ctx => {
    const action = String(ctx.args[0] || 'status').toLowerCase(); const current = runtime.settings.autoreply || { enabled: false, text: 'Thanks for your message. I will get back to you soon.' };
    if (action === 'status') return ctx.reply(`Auto-reply: ${current.enabled ? 'ON' : 'OFF'}\nMessage: ${current.text}`);
    if (action === 'off') { await runtime.setSetting?.('autoreply', { ...current, enabled: false }); return ctx.reply('Auto-reply is OFF.'); }
    if (action === 'on') { const text = ctx.args.slice(1).join(' ').trim() || current.text; if (text.length > 500) return ctx.reply('Auto-reply text must be 500 characters or fewer.'); await runtime.setSetting?.('autoreply', { enabled: true, text }); return ctx.reply('Auto-reply is ON.'); }
    return ctx.reply(`Usage: ${runtime.prefix}autoreply on [message] | off | status`);
  }, { ownerOnly: true });
  register('setstatus', 'Publish a WhatsApp Status update to mentioned contacts', async ctx => {
    const status = ctx.args.join(' ').trim(); const recipients = [...new Set(ctx.mentioned || [])];
    if (!status || status.length > 700) return ctx.reply(`Usage: ${runtime.prefix}setstatus @contact your status text`);
    if (!recipients.length) return ctx.reply('Mention at least one contact. WhatsApp Status publishing requires an explicit audience list.');
    try { const post = await sock.sendMessage('status@broadcast', { text: status }, { statusJidList: recipients, broadcast: true }); return ctx.reply(`Status published to ${recipients.length} selected contact(s). Message ID: ${post?.key?.id || 'sent'}`); }
    catch { return ctx.reply('WhatsApp could not publish this Status update.'); }
  }, { ownerOnly: true });
  register('setbio', 'Update the paired WhatsApp account bio/status', async ctx => {
    const status = ctx.args.join(' ').trim(); if (!status || status.length > 139) return ctx.reply(`Usage: ${runtime.prefix}setbio your bio (max 139 characters)`);
    try { await sock.updateProfileStatus(status); await runtime.setSetting?.('profileStatus', status); return ctx.reply('WhatsApp bio/status updated.'); }
    catch { return ctx.reply('WhatsApp could not update the account bio/status.'); }
  }, { ownerOnly: true });
  register('settimezone', 'Set the preferred time zone for bot responses', async ctx => {
    const zone = ctx.args[0]; if (!zone) return ctx.reply(`Usage: ${runtime.prefix}settimezone Africa/Harare`);
    try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); await runtime.setSetting?.('timezone', zone); return ctx.reply(`Time zone set to ${zone}.`); }
    catch { return ctx.reply('That time zone is not recognised. Use an IANA name such as Africa/Harare.'); }
  }, { ownerOnly: true });
  register('setlanguage', 'Set the preferred response language code', async ctx => {
    const language = String(ctx.args[0] || '').toLowerCase(); if (!/^[a-z]{2}(-[a-z]{2})?$/.test(language)) return ctx.reply(`Usage: ${runtime.prefix}setlanguage en or en-gb`);
    await runtime.setSetting?.('language', language); return ctx.reply(`Preferred language set to ${language}. This preference is stored; translation features still require their own provider.`);
  }, { ownerOnly: true });
  register('botsettings', 'Show saved paired-account bot settings', async ctx => {
    const s = runtime.settings || {}; return ctx.reply(`BOT SETTINGS\nPrefix: ${runtime.prefix}\nMode: ${runtime.mode}\nAuto-read: ${s.autoread ? 'ON' : 'OFF'}\nAuto-typing: ${s.autotyping ? 'ON' : 'OFF'}\nAuto-reply: ${s.autoreply?.enabled ? 'ON' : 'OFF'}\nTime zone: ${s.timezone || 'Host default'}\nLanguage: ${s.language || 'en'}`);
  });
  register('automationstatus', 'Show saved automation settings', async ctx => { const s = runtime.settings || {}; return ctx.reply(`AUTOMATION STATUS\nAuto-read: ${s.autoread ? 'ON' : 'OFF'}\nAuto-typing: ${s.autotyping ? 'ON' : 'OFF'}\nAuto-reply: ${s.autoreply?.enabled ? 'ON' : 'OFF'}`); });

  // Durable reminders are stored in Supabase and delivered by the active
  // session worker; they survive Render restarts and ephemeral disk loss.
  function parseReminderDelay(value) {
    const match = String(value || '').match(/^(\d{1,5})(s|m|h|d)$/i); if (!match) return null;
    const amount = Number(match[1]); const unit = match[2].toLowerCase(); const factor = { s:1000, m:60_000, h:3_600_000, d:86_400_000 }[unit];
    const ms = amount * factor; return ms >= 30_000 && ms <= 30 * 86_400_000 ? ms : null;
  }
  const createReminder = async ctx => {
    const delay = parseReminderDelay(ctx.args[0]); const text = ctx.args.slice(1).join(' ').trim();
    if (!delay || !text || text.length > 1000) return ctx.reply(`Usage: ${runtime.prefix}remind 10m take a break (30 seconds to 30 days)`);
    try { const reminder = await runtime.reminders.create({ targetJid: ctx.chat, text, dueAt: new Date(Date.now() + delay).toISOString(), createdBy: ctx.sender }); return ctx.reply(`Reminder #${reminder.id} saved. I will send it in this chat at ${new Date(reminder.due_at).toLocaleString()}.`); }
    catch { return ctx.reply('Could not save your reminder. Check the Supabase connection.'); }
  };
  register('remind', 'Create a durable reminder in this chat', createReminder);
  register('reminder', 'Create a durable reminder in this chat', createReminder);
  register('remindme', 'Create a durable reminder in this chat', createReminder);
  const listReminders = async ctx => { try { const rows = await runtime.reminders.list(20); return ctx.reply(rows.length ? `UPCOMING REMINDERS\\n${rows.map(r=>`#${r.id} · ${new Date(r.due_at).toLocaleString()} · ${r.reminder_text}`).join('\\n')}` : 'No pending reminders.'); } catch { return ctx.reply('Could not load reminders.'); } };
  register('reminders', 'List pending reminders for this paired account', listReminders);
  register('reminderlist', 'List pending reminders for this paired account', listReminders);
  register('cancelreminder', 'Cancel a pending reminder by ID', async ctx => { const id = Number(ctx.args[0]); if (!Number.isSafeInteger(id) || id <= 0) return ctx.reply(`Usage: ${runtime.prefix}cancelreminder [reminder ID]`); try { const cancelled = await runtime.reminders.cancel(id); return ctx.reply(cancelled ? `Reminder #${id} cancelled.` : 'Reminder not found or already processed.'); } catch { return ctx.reply('Could not cancel that reminder.'); } });

  // Contact book commands backed by a per-session Supabase contact cache.
  const normalizeContactNumber = value => String(value || '').replace(/\D/g,'');
  const vcardEscape = value => String(value || '').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
  const getContacts = async () => {
    try { const rows = await runtime.contacts?.list(5000); if (rows) { runtime.contactCache = new Map(rows.map(c=>[c.jid,c])); return rows; } }
    catch (error) { runtime.logger.warn({err:error},'Contact list read failed'); }
    return [...runtime.contactCache.values()];
  };
  register('contactlist', 'List contacts saved for this paired account', async ctx => { const rows=await getContacts(); const page=rows.slice(0,80); return ctx.reply(rows.length?`CONTACTS (${rows.length})\n${page.map((c,i)=>`${i+1}. ${c.full_name||c.notify||'Unknown'} — ${c.phone_number||c.jid}`).join('\n')}${rows.length>80?'\nShowing first 80.':''}`:'No contacts are saved in the contact cache.'); });
  register('contactsearch', 'Search saved contacts by name or number', async ctx => { const query=ctx.args.join(' ').trim().toLowerCase(); if(!query) return ctx.reply(`Usage: ${runtime.prefix}contactsearch name or number`); const rows=await getContacts(); const matches=rows.filter(c=>`${c.full_name||''} ${c.notify||''} ${c.phone_number||''} ${c.jid}`.toLowerCase().includes(query)).slice(0,30); return ctx.reply(matches.length?`CONTACT SEARCH (${matches.length})\n${matches.map(c=>`• ${c.full_name||c.notify||'Unknown'} — ${c.phone_number||c.jid}`).join('\n')}`:'No matching contacts found.'); });
  register('contactimport', 'Save a contact to WhatsApp and this paired account cache', async ctx => {
    const number=normalizeContactNumber(ctx.args[0]); const name=ctx.args.slice(1).join(' ').trim(); if(number.length<7||number.length>15||!name||name.length>100) return ctx.reply(`Usage: ${runtime.prefix}contactimport 2637XXXXXXXX Full Name`);
    const jid=`${number}@s.whatsapp.net`; try { await sock.addOrEditContact(jid,{fullName:name,firstName:name.split(/\s+/)[0],saveOnPrimaryAddressbook:true}); const contact={id:jid,phoneNumber:number,fullName:name}; await runtime.contacts?.upsert([contact]); runtime.contactCache.set(jid,{jid,phone_number:number,full_name:name}); return ctx.reply(`Contact ${name} saved.`); }
    catch { return ctx.reply('WhatsApp could not save this contact.'); }
  }, { ownerOnly:true });
  register('contactshare', 'Share a contact card in the current chat', async ctx => {
    const number=normalizeContactNumber(ctx.args[0]); const name=ctx.args.slice(1).join(' ').trim(); if(number.length<7||number.length>15||!name||name.length>100) return ctx.reply(`Usage: ${runtime.prefix}contactshare 2637XXXXXXXX Full Name`);
    const vcard=`BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${vcardEscape(name)}\r\nTEL;type=CELL;type=VOICE;waid=${number}:+${number}\r\nEND:VCARD`;
    return sock.sendMessage(ctx.chat,{contacts:{displayName:name,contacts:[{vcard}]}},{quoted:ctx.msg});
  });
  register('contactcheck', 'Check whether a phone number is registered on WhatsApp', async ctx => { const number=normalizeContactNumber(ctx.args[0]); if(number.length<7||number.length>15) return ctx.reply(`Usage: ${runtime.prefix}contactcheck 2637XXXXXXXX`); try { const result=await sock.onWhatsApp(number); const found=result?.[0]; return ctx.reply(found?`WhatsApp account found: ${found.jid}${found.lid?`\\nLID: ${found.lid}`:''}`:'This number was not returned as a WhatsApp account.'); } catch { return ctx.reply('Could not verify this number right now.'); } });
  register('contactexport', 'Export saved contacts as a vCard file', async ctx => { const rows=await getContacts(); if(!rows.length) return ctx.reply('No saved contacts to export.'); const cards=rows.map(c=>`BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${vcardEscape(c.full_name||c.notify||'Contact')}\r\nTEL;TYPE=CELL:${vcardEscape(c.phone_number||c.jid.split('@')[0])}\r\nEND:VCARD`).join('\r\n'); const buffer=Buffer.from(cards,'utf8'); return sock.sendMessage(ctx.chat,{document:buffer,mimetype:'text/vcard',fileName:'thanxiee-contacts.vcf',caption:`Exported ${rows.length} contacts.`},{quoted:ctx.msg}); }, { ownerOnly:true });
  register('contactreset', 'Clear this paired account saved contact cache', async ctx => { if(String(ctx.args[0]||'').toLowerCase()!=='confirm') return ctx.reply(`This clears the bot's saved contact cache for this paired account. Run ${runtime.prefix}contactreset confirm.`); try { await runtime.contacts?.clear(); runtime.contactCache.clear(); return ctx.reply('Saved contact cache cleared. Contacts in the phone address book are unchanged.'); } catch { return ctx.reply('Could not clear the saved contact cache.'); } }, { ownerOnly:true });
  register('getcontact', 'Look up a contact name for a number or mention', async ctx => commands.get('getname').handler(ctx));

  const statusTarget = ctx => ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : null);
  for (const [name,muted] of [['statusmute',true],['statusunmute',false]]) register(name, `${muted?'Mute':'Unmute'} a contact's WhatsApp Status updates`, async ctx => {
    const target=statusTarget(ctx); if(!target) return ctx.reply(`Usage: ${runtime.prefix}${name} @contact or phone number`);
    try { await sock.updateStatusMute(target,muted); return ctx.reply(`Status updates ${muted?'muted':'unmuted'} for @${target.split('@')[0]}.`,{mentions:[target]}); }
    catch { return ctx.reply('WhatsApp could not update Status mute settings.'); }
  }, { ownerOnly:true });
  register('antistatus', 'Alias for muting a contact Status feed', async ctx => commands.get('statusmute').handler(ctx), { ownerOnly:true });
  register('statusinfo', 'Fetch the About text for a contact', async ctx => { const target=statusTarget(ctx); if(!target) return ctx.reply(`Usage: ${runtime.prefix}statusinfo @contact or phone number`); try { const [entry]=await sock.fetchStatus(target)||[]; return ctx.reply(entry?.status?.status ? `About: ${entry.status.status}\nUpdated: ${entry.status.setAt || 'Unknown'}` : 'No About text is available for this contact.'); } catch { return ctx.reply('Could not fetch this contact About text.'); } });
  register('statusreply', 'Send a private reply to the author of a quoted Status', async ctx => { const target=ctx.quotedSender||ctx.mentioned[0]; const text=ctx.args.join(' ').trim(); if(!target||!text) return ctx.reply(`Reply to a Status or mention its author: ${runtime.prefix}statusreply @contact your message`); try { await sock.sendMessage(target,{text}); return ctx.reply('Status reply sent privately.'); } catch { return ctx.reply('Could not send a private Status reply.'); } });
  register('statusreact', 'React to a quoted WhatsApp Status update', async ctx => { const key=ctx.quotedKey; const emoji=ctx.args[0]||'💚'; if(!key?.participant||!key?.id) return ctx.reply('Reply directly to a Status update and run .statusreact [emoji].'); try { await sock.sendMessage('status@broadcast',{react:{text:emoji,key}}); return ctx.reply('Status reaction sent.'); } catch { return ctx.reply('Could not react to this Status.'); } });
  register('autostatus', 'Enable or disable automatic Status view receipts', async ctx => { const value=String(ctx.args[0]||'status').toLowerCase(); if(value==='status') return ctx.reply(`Auto-view Status: ${runtime.settings.autoreadstatus?'ON':'OFF'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}autostatus on|off`); await runtime.setSetting?.('autoreadstatus',value==='on'); return ctx.reply(`Auto-view Status ${value.toUpperCase()}.`); }, { ownerOnly:true });
  register('statusview', 'List recently received WhatsApp Status updates', async ctx => { const rows=[...runtime.statusCache.values()].filter(row=>Date.now()-row.at<24*60*60_000).sort((a,b)=>b.at-a.at).slice(0,30); return ctx.reply(rows.length?`RECENT STATUSES\n${rows.map((row,i)=>`${i+1}. @${String(row.sender||'unknown').split('@')[0]} — ${row.kind} — ${new Date(row.at).toLocaleString()} — ID ${row.id}`).join('\n')}`:'No recent Status updates are cached in this runtime.'); });
  register('status', 'Show recently received WhatsApp Status updates', async ctx => commands.get('statusview').handler(ctx));
  const saveStatus = async ctx => {
    const key=ctx.quotedKey; if(!key?.id) return ctx.reply('Reply to a Status update and run .statusdownload.');
    const row=runtime.statusCache.get(key.id)||runtime.statusCache.get(`status@broadcast:${key.id}`); if(!row) return ctx.reply('That Status is no longer in the recent cache.');
    try {
      const baileys=await import('@whiskeysockets/baileys'); const buffer=await baileys.downloadMediaMessage(row.message,'buffer',{}, {logger:runtime.logger});
      let container=row.message.message||{}; for(let i=0;i<5;i++){const nested=container.ephemeralMessage?.message||container.viewOnceMessage?.message||container.viewOnceMessageV2?.message||container.viewOnceMessageV2Extension?.message||container.documentWithCaptionMessage?.message;if(!nested)break;container=nested;}
      const content=container.imageMessage||container.videoMessage||container.audioMessage||container.documentMessage||{}; const mime=content.mimetype||'application/octet-stream'; const ext=mime.split('/')[1]?.split(';')[0]||'bin';
      const stored=await runtime.storage.upload(runtime.sessionId,`statuses/${row.id}.${ext}`,buffer,mime,{upsert:true});
      if(mime.startsWith('image/')) await sock.sendMessage(ctx.chat,{image:buffer,caption:`Saved Status from @${String(row.sender).split('@')[0]}.`,mentions:[row.sender]},{quoted:ctx.msg});
      else if(mime.startsWith('video/')) await sock.sendMessage(ctx.chat,{video:buffer,caption:`Saved Status from @${String(row.sender).split('@')[0]}.`,mentions:[row.sender]},{quoted:ctx.msg});
      else await sock.sendMessage(ctx.chat,{document:buffer,mimetype:mime,fileName:`status-${row.id}.${ext}`,caption:`Saved Status from @${String(row.sender).split('@')[0]}.`,mentions:[row.sender]},{quoted:ctx.msg});
      return ctx.reply(`Status saved to private storage: ${stored.path}`);
    } catch { return ctx.reply('Could not save this Status. It may have expired or its media is unavailable.'); }
  };
  register('statusdownload','Download a quoted Status and store a private copy',saveStatus);
  register('statussave','Save a quoted Status to private Supabase Storage',saveStatus);

  // AFK, text styling and lightweight single-player games.
  register('afk', 'Set an away message for incoming direct messages', async ctx => { const reason = ctx.args.join(' ').trim().slice(0,300); await runtime.setSetting?.('afk', { enabled: true, reason, since: new Date().toISOString() }); return ctx.reply(`AFK is ON.${reason ? `\nReason: ${reason}` : ''}`); }, { ownerOnly: true });
  register('back', 'Clear the paired account AFK status', async ctx => { await runtime.setSetting?.('afk', { enabled: false, reason: '', since: null }); return ctx.reply('Welcome back. AFK is OFF.'); }, { ownerOnly: true });
  register('font', 'Convert text to Unicode bold, italic or monospace', async ctx => {
    const [style, ...rest] = ctx.args; const hasStyle = ['bold','italic','mono'].includes(String(style || '').toLowerCase()); const text = hasStyle ? rest.join(' ') : ctx.args.join(' ');
    if (!text || text.length > 500) return ctx.reply(`Usage: ${runtime.prefix}font bold|italic|mono your text`);
    const mode = hasStyle ? String(style).toLowerCase() : 'bold';
    const bases = { bold: 0x1d400, italic: 0x1d434, mono: 0x1d670 };
    const convert = ch => { const code = ch.codePointAt(0); if (code >= 65 && code <= 90) return String.fromCodePoint(bases[mode] + code - 65); if (code >= 97 && code <= 122) return String.fromCodePoint(bases[mode] + 26 + code - 97); if (code >= 48 && code <= 57 && mode === 'mono') return String.fromCodePoint(0x1d7f6 + code - 48); return ch; };
    return ctx.reply([...text].map(convert).join(''));
  });
  const triviaQuestions = [
    { q: 'Which planet is known as the Red Planet?', a: 'mars' },
    { q: 'How many sides does a hexagon have?', a: '6' },
    { q: 'What is the largest ocean on Earth?', a: 'pacific' },
    { q: 'Which gas do plants absorb from the atmosphere?', a: 'carbon dioxide' },
    { q: 'What is the capital city of Japan?', a: 'tokyo' }
  ];
  const startTrivia = async ctx => { const item = triviaQuestions[crypto.randomInt(triviaQuestions.length)]; runtime.triviaChallenges ||= new Map(); runtime.triviaChallenges.set(ctx.sender, { answer: item.a, at: Date.now() }); return ctx.reply(`TRIVIA\n${item.q}\nAnswer with ${runtime.prefix}guess [answer]`); };
  register('trivia', 'Start a short trivia question', startTrivia);
  register('quiz', 'Start a short trivia question', startTrivia);
  register('tictactoe', 'Play tic-tac-toe against the bot', async ctx => {
    runtime.ticTacToe ||= new Map(); const key = `${ctx.chat}:${ctx.sender}`; const args = ctx.args.map(v=>v.toLowerCase());
    let game = runtime.ticTacToe.get(key);
    if (!game || args[0] === 'start' || args[0] === 'new') { game = { board: Array(9).fill(' '), turn: 'X' }; runtime.ticTacToe.set(key, game); return ctx.reply('TIC-TAC-TOE\n' + renderBoard(game.board) + `\nYou are X. Use ${runtime.prefix}tictactoe 1-9 to move.`); }
    const pos = Number(args[0]) - 1; if (!Number.isInteger(pos) || pos < 0 || pos > 8 || game.board[pos] !== ' ') return ctx.reply(`Choose an empty square from 1 to 9.\n${renderBoard(game.board)}`);
    game.board[pos] = 'X'; let result = boardWinner(game.board); if (result) { runtime.ticTacToe.delete(key); return ctx.reply(`${renderBoard(game.board)}\n${result === 'X' ? 'You win!' : 'Draw.'}`); }
    const available = game.board.map((v,i)=>v === ' ' ? i : -1).filter(i=>i>=0); if (available.length) game.board[available[crypto.randomInt(available.length)]] = 'O';
    result = boardWinner(game.board); if (result) runtime.ticTacToe.delete(key);
    return ctx.reply(`TIC-TAC-TOE\n${renderBoard(game.board)}\n${result === 'O' ? 'Bot wins.' : result === 'D' ? 'Draw.' : 'Your turn. Use .tictactoe 1-9.'}`);
  });
  function renderBoard(board) { return `${board[0]}|${board[1]}|${board[2]}\n-+-+-\n${board[3]}|${board[4]}|${board[5]}\n-+-+-\n${board[6]}|${board[7]}|${board[8]}`.replace(/ /g,'·'); }
  function boardWinner(b) { for (const [a,c,d] of [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]) if (b[a] !== ' ' && b[a] === b[c] && b[c] === b[d]) return b[a]; return b.every(v=>v!==' ') ? 'D' : null; }
  register('hangman', 'Start a word-guessing challenge', async ctx => { const words=['thanxiee','javascript','whatsapp','security','database']; const word=words[crypto.randomInt(words.length)]; runtime.hangman ||= new Map(); runtime.hangman.set(ctx.sender,{word,guessed:[],at:Date.now()}); return ctx.reply(`HANGMAN\n${[...word].map(()=> '_').join(' ')}\nGuess a letter or full word with ${runtime.prefix}guess [letter/word].`); });
  register('meme', 'Fetch a random meme from the public meme API', async ctx => { try { const data = await fetchJson('https://meme-api.com/gimme'); if (!data.url) return ctx.reply('No meme was returned.'); return sock.sendMessage(ctx.chat, { image: { url: data.url }, caption: `${data.title || 'Random meme'}\nr/${data.subreddit || 'memes'}` }, { quoted: ctx.msg }); } catch { return ctx.reply('Meme service is temporarily unavailable.'); } });

  // Polls and small network utilities.
  const parsePipeArgs = text => String(text || '').split('|').map(part => part.trim()).filter(Boolean);
  const sendPoll = async (ctx, multiple) => {
    const parts = parsePipeArgs(ctx.args.join(' '));
    if (parts.length < 3) return ctx.reply(`Usage: ${runtime.prefix}poll Question | Option 1 | Option 2`);
    const question = parts[0].slice(0, 250); const values = parts.slice(1, 13).map(v => v.slice(0, 100));
    if (values.length < 2) return ctx.reply('A poll needs at least two options.');
    return sock.sendMessage(ctx.chat, { poll: { name: question, values, selectableCount: multiple ? values.length : 1 } });
  };
  register('poll', 'Create a single-choice WhatsApp poll', async ctx => sendPoll(ctx, false));
  register('autopoll', 'Alias for creating a WhatsApp poll', async ctx => commands.get('poll').handler(ctx));
  register('autobio', 'Alias for updating the paired WhatsApp account bio', async ctx => commands.get('setbio').handler(ctx), { ownerOnly:true });
  register('pollmulti', 'Create a multiple-choice WhatsApp poll', async ctx => sendPoll(ctx, true));
  register('qr', 'Generate a QR code for text or a URL', async ctx => {
    const value = ctx.args.join(' ').trim(); if (!value || value.length > 1500) return ctx.reply(`Usage: ${runtime.prefix}qr text or URL (max 1500 characters)`);
    const url = `https://api.qrserver.com/v1/create-qr-code/?size=500x500&format=png&data=${encodeURIComponent(value)}`;
    return sock.sendMessage(ctx.chat, { image: { url }, caption: 'QR code generated by WANNA-CRY THANXIEE.' }, { quoted: ctx.msg });
  });
  register('shorturl', 'Shorten an HTTP or HTTPS URL using is.gd', async ctx => {
    let url; try { url = new URL(ctx.args[0]); } catch { return ctx.reply(`Usage: ${runtime.prefix}shorturl https://example.com/page`); }
    if (!['http:','https:'].includes(url.protocol)) return ctx.reply('Only HTTP and HTTPS URLs can be shortened.');
    try { const response = await fetch(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(url.toString())}`, { signal: AbortSignal.timeout(8000) }); const result = (await response.text()).trim(); if (!response.ok || !result.startsWith('https://')) throw new Error('Shortener rejected the URL'); return ctx.reply(`Short URL: ${result}`); }
    catch { return ctx.reply('URL shortening is temporarily unavailable.'); }
  });
  async function webSearch(ctx) {
    const key = process.env.BRAVE_SEARCH_API_KEY; const query = ctx.args.join(' ').trim();
    if (!key) return ctx.reply('Web search is not configured. Add BRAVE_SEARCH_API_KEY to enable it.');
    if (!query || query.length > 200) return ctx.reply(`Usage: ${runtime.prefix}search your query`);
    try { const response = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=5`, { headers: { 'x-subscription-token': key, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }); if (!response.ok) throw new Error('Search provider error'); const data = await response.json(); const results = (data.web?.results || []).slice(0,5); return ctx.reply(results.length ? `SEARCH: ${query}\n\n${results.map((r,i)=>`${i+1}. ${r.title}\n${r.description || ''}\n${r.url}`).join('\n\n').slice(0,3000)}` : 'No results found.'); }
    catch { return ctx.reply('Web search is temporarily unavailable.'); }
  }
  register('image','Search for a safe public image using the configured Brave Images API',async ctx=>{const query=ctx.args.join(' ').trim();if(!query)return ctx.reply(`Usage: ${runtime.prefix}image search terms`);if(!process.env.BRAVE_SEARCH_API_KEY)return ctx.reply('Image search requires BRAVE_SEARCH_API_KEY.');try{const url=`https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=5&safesearch=moderate`;const response=await fetch(url,{headers:{'X-Subscription-Token':process.env.BRAVE_SEARCH_API_KEY,Accept:'application/json'},signal:AbortSignal.timeout(15_000)});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.message||`Brave returned ${response.status}`);const item=payload.results?.[0];const imageUrl=item?.properties?.url||item?.thumbnail?.src||item?.url;if(!validImageUrl(imageUrl))return ctx.reply('No safe public image result was found.');return sock.sendMessage(ctx.chat,{image:{url:imageUrl},caption:`Image search: ${item.title||query}\nSource: ${item.url||imageUrl}`},{quoted:ctx.msg});}catch{return ctx.reply('Image search is unavailable. Check the Brave API key and quota.');}});
  register('lyrics','Find a song lyrics page without reproducing copyrighted lyrics',async ctx=>{const query=ctx.args.join(' ').trim();if(!query)return ctx.reply(`Usage: ${runtime.prefix}lyrics artist - song`);if(!process.env.GENIUS_API_KEY)return ctx.reply('Lyrics search requires GENIUS_API_KEY.');try{const response=await fetch(`https://api.genius.com/search?q=${encodeURIComponent(query)}`,{headers:{Authorization:`Bearer ${process.env.GENIUS_API_KEY}`},signal:AbortSignal.timeout(15_000)});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error('Genius request failed');const result=payload.response?.hits?.[0]?.result;if(!result?.url)return ctx.reply('No matching lyrics page was found.');return ctx.reply(`SONG FOUND\n${result.title}\nArtist: ${result.primary_artist?.name||'Unknown'}\nLyrics page: ${result.url}\nI provide the source link rather than reproducing copyrighted lyrics.`);}catch{return ctx.reply('Lyrics search is unavailable. Check the Genius API key and quota.');}});

  register('search', 'Search the web using the optional Brave Search API', webSearch);
  register('google', 'Search the web using the optional Brave Search API', webSearch);
  register('news', 'Search recent news using the optional NewsAPI key', async ctx => {
    const key = process.env.NEWS_API_KEY; const query = ctx.args.join(' ').trim(); if (!key) return ctx.reply('News search is not configured. Add NEWS_API_KEY to enable it.'); if (!query || query.length > 120) return ctx.reply(`Usage: ${runtime.prefix}news topic`);
    try { const response = await fetch(`https://newsapi.org/v2/everything?q=${encodeURIComponent(query)}&sortBy=publishedAt&pageSize=5&apiKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(10_000) }); const data = await response.json(); if (!response.ok) throw new Error(data.message || 'News provider error'); const articles = data.articles || []; return ctx.reply(articles.length ? `NEWS: ${query}\n\n${articles.map((a,i)=>`${i+1}. ${a.title}\n${a.source?.name || ''} · ${a.publishedAt || ''}\n${a.url}`).join('\n\n').slice(0,3000)}` : 'No recent articles found.'); }
    catch { return ctx.reply('News search is temporarily unavailable.'); }
  });
  register('movie', 'Look up a movie using the optional OMDb API key', async ctx => {
    const key = process.env.OMDB_API_KEY; const title = ctx.args.join(' ').trim(); if (!key) return ctx.reply('Movie lookup is not configured. Add OMDB_API_KEY to enable it.'); if (!title || title.length > 100) return ctx.reply(`Usage: ${runtime.prefix}movie movie title`);
    try { const response = await fetch(`https://www.omdbapi.com/?apikey=${encodeURIComponent(key)}&t=${encodeURIComponent(title)}`, { signal: AbortSignal.timeout(8000) }); const data = await response.json(); if (data.Response === 'False') return ctx.reply('Movie not found.'); return ctx.reply(`${data.Title} (${data.Year})\nGenre: ${data.Genre}\nRuntime: ${data.Runtime}\nIMDb: ${data.imdbRating}\nPlot: ${String(data.Plot || '').slice(0,1200)}\n${data.Website || ''}`); }
    catch { return ctx.reply('Movie lookup is temporarily unavailable.'); }
  });

  register('logcheck', 'Show recent command error log health', async ctx => { const errors = runtime.recentErrors || []; return ctx.reply(`ERROR LOG\nStored entries: ${errors.length}/100\nLast error: ${errors.at(-1)?.message || 'None'}`); }, { ownerOnly: true });
  register('errorlog', 'Show recent command errors for this paired session', async ctx => { const errors = (runtime.recentErrors || []).slice(-20).reverse(); return ctx.reply(errors.length ? `RECENT ERRORS\n${errors.map(e=>`• ${e.at} · ${e.command} · ${e.message}`).join('\n').slice(0,3000)}` : 'No command errors recorded in this runtime.'); }, { ownerOnly: true });
  register('antidm', 'Enable or disable the direct-message protection suite', async ctx => commands.get('antidmb').handler(ctx), { ownerOnly: true });

  // Diagnostics use process-local and host-provided metrics only; they never
  // pretend that Render's ephemeral filesystem is durable storage.
  const mb = value => `${(value / 1024 / 1024).toFixed(1)} MB`;
  register('memory', 'Show Node.js process memory usage', async ctx => { const m = process.memoryUsage(); return ctx.reply(`PROCESS MEMORY\nRSS: ${mb(m.rss)}\nHeap used: ${mb(m.heapUsed)}\nHeap total: ${mb(m.heapTotal)}\nExternal: ${mb(m.external)}`); });
  register('cpu', 'Show CPU count and load averages', async ctx => { const cpus = os.cpus(); return ctx.reply(`CPU CORES: ${cpus.length}\nLoad average (1m/5m/15m): ${os.loadavg().map(v => v.toFixed(2)).join(' / ')}`); });
  register('ram', 'Show system memory usage', async ctx => { const total = os.totalmem(), free = os.freemem(); return ctx.reply(`SYSTEM RAM\nTotal: ${mb(total)}\nFree: ${mb(free)}\nUsed: ${mb(total - free)}\nUsage: ${((total - free) / total * 100).toFixed(1)}%`); });
  register('storage', 'Show persistent storage providers and runtime filesystem capacity', async ctx => { const providers = `PRIMARY DATABASE: Supabase Postgres\nPRIMARY OBJECT STORAGE: Supabase Storage\nSECONDARY OBJECT MIRROR: ${process.env.B2_BUCKET ? 'Backblaze B2 configured' : 'Not configured'}\nWHATSAPP AUTH: AES-256-GCM encrypted in Supabase`; try { const stat = await fs.statfs(process.cwd()); const total = Number(stat.blocks) * Number(stat.bsize), free = Number(stat.bavail) * Number(stat.bsize); return ctx.reply(`${providers}\n\nRUNTIME FILESYSTEM (EPHEMERAL ON RENDER FREE)\nTotal: ${mb(total)}\nAvailable: ${mb(free)}\nUsed: ${mb(total - free)}\nPersistent local disk: Not used`); } catch { return ctx.reply(`${providers}\n\nRuntime filesystem capacity is not exposed by this hosting runtime.`); } });
  register('healthcheck', 'Check bot process health', async ctx => ctx.reply(`HEALTH: OK\nNode: ${process.version}\nUptime: ${fmtDuration(process.uptime() * 1000)}\nWhatsApp: ${sock.user ? 'Connected' : 'Connecting / unavailable'}\nMemory RSS: ${mb(process.memoryUsage().rss)}`));
  const systemReport = async ctx => { const m = process.memoryUsage(), total = os.totalmem(), free = os.freemem(); return ctx.reply(`SYSTEM DIAGNOSTIC\nPlatform: ${os.platform()} ${os.arch()}\nNode: ${process.version}\nCPU cores: ${os.cpus().length}\nLoad: ${os.loadavg().map(v => v.toFixed(2)).join(' / ')}\nRAM: ${mb(total - free)} / ${mb(total)}\nProcess RSS: ${mb(m.rss)}\nUptime: ${fmtDuration(process.uptime() * 1000)}\nWhatsApp: ${sock.user ? 'Connected' : 'Not connected'}`); };
  for (const name of ['systemcheck','diagnose','diagnosticreport']) register(name, 'Show a system diagnostic report', systemReport);
  register('botstatus', 'Show this paired WhatsApp session status', async ctx => ctx.reply(`BOT: ${identity.botName}\nSession: ${runtime.sessionId || 'Unknown'}\nNumber: ${runtime.phoneNumber || 'Unknown'}\nWhatsApp: ${sock.user ? 'ONLINE' : 'CONNECTING / OFFLINE'}\nUptime: ${fmtDuration(process.uptime() * 1000)}`));
  register('connection', 'Show current WhatsApp connection status', async ctx => ctx.reply(`WhatsApp connection: ${sock.user ? 'ONLINE' : 'NOT CONNECTED'}\nAccount: ${sock.user?.id || 'Not available'}`));
  for (const name of ['latency','pingtest']) register(name, 'Measure bot command response time', async ctx => { const start = process.hrtime.bigint(); await ctx.reply('Measuring…'); const elapsed = Number(process.hrtime.bigint() - start) / 1e6; return ctx.reply(`Bot response latency: ${elapsed.toFixed(1)} ms`); });
  register('sessioncheck', 'Check the current paired session identity', async ctx => ctx.reply(`Session: ${runtime.sessionId || 'Unknown'}\nWhatsApp connected: ${sock.user ? 'Yes' : 'No'}\nAccount: ${sock.user?.id || 'Not available'}`));
  register('sessioninfo', 'Show current paired session details', async ctx => ctx.reply(`SESSION INFO\nID: ${runtime.sessionId || 'Unknown'}\nPhone: ${runtime.phoneNumber || 'Unknown'}\nConnected account: ${sock.user?.id || 'Not available'}\nRuntime uptime: ${fmtDuration(process.uptime() * 1000)}`));
  register('databasecheck', 'Check access to persistent session storage', async ctx => {
    try { const row = await runtime.databaseCheck?.(); return ctx.reply(row ? 'Supabase database: CONNECTED\nSession registry: accessible.' : 'Supabase database: CONNECTED\nSession row: not found.'); }
    catch { return ctx.reply('Supabase database: CHECK FAILED. Check Render environment variables and Supabase availability.'); }
  });
  register('dependencycheck', 'Show important runtime dependency versions', async ctx => { const pkg = require('../../package.json'); return ctx.reply(`NODE: ${process.version}\nBAILEYS: ${pkg.dependencies['@whiskeysockets/baileys']}\nSUPABASE: ${pkg.dependencies['@supabase/supabase-js']}\nEXPRESS: ${pkg.dependencies.express}\nPINO: ${pkg.dependencies.pino}`); });

  // WhatsApp account privacy controls supported by the current Baileys API.
  const privacyChoices = ['all','contacts','contact_blacklist','none'];
  register('privacycheck', 'Fetch the paired WhatsApp account privacy settings', async ctx => {
    try { const p = await sock.fetchPrivacySettings(true); return ctx.reply(`WHATSAPP PRIVACY\nLast seen: ${p.last || 'Unknown'}\nOnline: ${p.online || 'Unknown'}\nProfile photo: ${p.profile || 'Unknown'}\nAbout: ${p.status || 'Unknown'}\nRead receipts: ${p.readreceipts || 'Unknown'}\nGroups: ${p.groupadd || 'Unknown'}\nMessages: ${p.messages || 'Unknown'}\nCalls: ${p.calladd || 'Unknown'}`); }
    catch { return ctx.reply('WhatsApp could not fetch privacy settings.'); }
  }, { ownerOnly: true });
  register('privacy', 'Show the current WhatsApp privacy settings', async ctx => { try { const p = await sock.fetchPrivacySettings(true); return ctx.reply(`Last seen: ${p.last}\nOnline: ${p.online}\nProfile photo: ${p.profile}\nAbout: ${p.status}\nRead receipts: ${p.readreceipts}\nGroups: ${p.groupadd}`); } catch { return ctx.reply('Privacy settings are unavailable.'); } }, { ownerOnly: true });
  register('privacyprofile', 'Set who can see the paired account profile photo', async ctx => { const value = String(ctx.args[0] || '').toLowerCase(); if (!privacyChoices.includes(value)) return ctx.reply(`Usage: ${runtime.prefix}privacyprofile all|contacts|contact_blacklist|none`); try { await sock.updateProfilePicturePrivacy(value); return ctx.reply(`Profile photo visibility set to ${value}.`); } catch { return ctx.reply('WhatsApp could not update profile photo privacy.'); } }, { ownerOnly: true });
  register('privacyphoto', 'Set profile photo visibility', async ctx => { const value = String(ctx.args[0] || '').toLowerCase(); if (!privacyChoices.includes(value)) return ctx.reply(`Usage: ${runtime.prefix}privacyphoto all|contacts|contact_blacklist|none`); try { await sock.updateProfilePicturePrivacy(value); return ctx.reply(`Profile photo visibility set to ${value}.`); } catch { return ctx.reply('WhatsApp could not update profile photo privacy.'); } }, { ownerOnly: true });
  register('privacylastseen', 'Set who can see the paired account last-seen time', async ctx => { const value = String(ctx.args[0] || '').toLowerCase(); if (!privacyChoices.includes(value)) return ctx.reply(`Usage: ${runtime.prefix}privacylastseen all|contacts|contact_blacklist|none`); try { await sock.updateLastSeenPrivacy(value); return ctx.reply(`Last-seen visibility set to ${value}.`); } catch { return ctx.reply('WhatsApp could not update last-seen privacy.'); } }, { ownerOnly: true });
  register('privacygroups', 'Set who can add the paired account to groups', async ctx => { const value = String(ctx.args[0] || '').toLowerCase(); if (!['all','contacts','contact_blacklist'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}privacygroups all|contacts|contact_blacklist`); try { await sock.updateGroupsAddPrivacy(value); return ctx.reply(`Group-add privacy set to ${value}.`); } catch { return ctx.reply('WhatsApp could not update group-add privacy.'); } }, { ownerOnly: true });
  register('statusprivacy', 'Set who can see the paired account About text (not Status updates)', async ctx => { const value = String(ctx.args[0] || '').toLowerCase(); if (!privacyChoices.includes(value)) return ctx.reply(`Usage: ${runtime.prefix}statusprivacy all|contacts|contact_blacklist|none`); try { await sock.updateStatusPrivacy(value); return ctx.reply(`About-text visibility set to ${value}. This does not change Status updates.`,); } catch { return ctx.reply('WhatsApp could not update About privacy.'); } }, { ownerOnly: true });
  register('privacyreset', 'Reset supported WhatsApp privacy controls to everyone', async ctx => {
    try {
      await Promise.all([sock.updateLastSeenPrivacy('all'), sock.updateOnlinePrivacy('all'), sock.updateProfilePicturePrivacy('all'), sock.updateStatusPrivacy('all'), sock.updateReadReceiptsPrivacy('all'), sock.updateGroupsAddPrivacy('all'), sock.updateMessagesPrivacy('all'), sock.updateCallPrivacy('all')]);
      return ctx.reply('Supported WhatsApp privacy settings reset to their broadest visibility.');
    } catch { return ctx.reply('Some privacy settings could not be reset. Run .privacycheck to review the current values.'); }
  }, { ownerOnly: true });

  register('groupactivitylog', 'Show recent group membership and setting events', async ctx => { const c = await readPolicy(ctx); const log = c.activity_log || []; return ctx.reply(log.length ? `GROUP ACTIVITY\n${log.slice(-20).reverse().map(e=>`• ${e.action} — ${(e.participants || []).map(j=>j.split('@')[0]).join(', ') || (e.changes || []).join(', ')} — ${new Date(e.at).toLocaleString()}`).join('\n')}` : 'No group activity recorded yet.'); }, { groupOnly: true });
  for (const [name,action] of [['groupjoinlog','add'],['groupleavelog','remove'],['groupadminlog','promote'],['groupdemotelog','demote']]) register(name, `Show recent ${action} events in this group`, async ctx => { const c = await readPolicy(ctx); const log = (c.activity_log || []).filter(e=>e.action === action); return ctx.reply(log.length ? `${name.toUpperCase()}\n${log.slice(-20).reverse().map(e=>`• ${(e.participants || []).join(', ')} — ${new Date(e.at).toLocaleString()}`).join('\n')}` : `No ${action} events recorded.`); }, { groupOnly: true });
  register('groupchanges', 'Show recent group setting changes', async ctx => { const c = await readPolicy(ctx); const log = (c.activity_log || []).filter(e=>e.action === 'group_update'); return ctx.reply(log.length ? `GROUP CHANGES\n${log.slice(-20).reverse().map(e=>`• ${(e.changes || []).join(', ')} — ${new Date(e.at).toLocaleString()}`).join('\n')}` : 'No group setting changes recorded.'); }, { groupOnly: true });
  register('grouphealth', 'Show group membership and settings health', async ctx => { try { const meta = await groupMeta(ctx); return ctx.reply(`GROUP HEALTH\nName: ${meta.subject}\nMembers: ${meta.participants.length}\nAdmins: ${meta.participants.filter(p=>p.admin||p.isAdmin).length}\nJoin approval: ${meta.joinApprovalMode ? 'ON' : 'OFF'}\nAnnouncements only: ${meta.announce ? 'ON' : 'OFF'}\nGroup suspended: ${meta.suspended ? 'YES' : 'NO'}`); } catch (error) { return safeReplyError(ctx,error); } }, { groupOnly: true });

  // Chat archive/clear/delete actions use the exact newest message key and
  // timestamp required by Baileys v7. Destructive actions require confirmation.
  const lastMessageForChat = ctx => {
    const key = ctx.msg?.key; const timestamp = Number(ctx.msg?.messageTimestamp);
    if (!key?.id || !key?.remoteJid || !Number.isFinite(timestamp) || timestamp <= 0 || (ctx.chat.endsWith('@g.us') && !key.fromMe && !key.participant)) return null;
    return [{ key, messageTimestamp: timestamp }];
  };
  register('archivechat', 'Archive the current WhatsApp chat', async ctx => { const lastMessages=lastMessageForChat(ctx); if(!lastMessages) return ctx.reply('Cannot archive: the latest message key or timestamp is unavailable.'); try { await sock.chatModify({ archive:true, lastMessages },ctx.chat); return; } catch { return ctx.reply('WhatsApp could not archive this chat.'); } }, { ownerOnly:true });
  register('unarchivechat', 'Unarchive the current WhatsApp chat', async ctx => { const lastMessages=lastMessageForChat(ctx); if(!lastMessages) return ctx.reply('Cannot unarchive: the latest message key or timestamp is unavailable.'); try { await sock.chatModify({ archive:false, lastMessages },ctx.chat); return; } catch { return ctx.reply('WhatsApp could not unarchive this chat.'); } }, { ownerOnly:true });
  register('clearchat', 'Clear messages from the current chat while keeping starred messages', async ctx => { if(String(ctx.args[0]||'').toLowerCase()!=='confirm') return ctx.reply(`This permanently clears messages from this chat on your account. Run ${runtime.prefix}clearchat confirm to proceed.`); const lastMessages=lastMessageForChat(ctx); if(!lastMessages) return ctx.reply('Cannot clear: the latest message key or timestamp is unavailable.'); try { await sock.chatModify({ clear:true, keepStarred:true, lastMessages },ctx.chat); return; } catch { return ctx.reply('WhatsApp could not clear this chat.'); } }, { ownerOnly:true });
  register('deletechat', 'Remove the current chat from the WhatsApp chat list', async ctx => { if(String(ctx.args[0]||'').toLowerCase()!=='confirm') return ctx.reply(`This removes the chat from your WhatsApp chat list. Run ${runtime.prefix}deletechat confirm to proceed.`); const lastMessages=lastMessageForChat(ctx); if(!lastMessages) return ctx.reply('Cannot delete: the latest message key or timestamp is unavailable.'); try { await sock.chatModify({ delete:true, lastMessages },ctx.chat); return; } catch { return ctx.reply('WhatsApp could not delete this chat.'); } }, { ownerOnly:true });
  for (const [alias,base] of [['chatarchive','archivechat'],['chatunarchive','unarchivechat'],['chatclear','clearchat'],['chatdelete','deletechat'],['chatpin','pinchat'],['chatunpin','unpinchat'],['chatmute','mutechat'],['chatunmute','unmutechat']]) register(alias, `Alias for ${base}`, async ctx => commands.get(base).handler(ctx), { ownerOnly:true });
  for (const [name,read] of [['markread',true],['markunread',false]]) register(name, `${read?'Mark':'Unmark'} the current chat as read`, async ctx => {
    const lastMessages=lastMessageForChat(ctx); if(!lastMessages) return ctx.reply('Cannot update read state: the latest message key or timestamp is unavailable.');
    try { await sock.chatModify({ markRead:read, lastMessages },ctx.chat); return; } catch { return ctx.reply('WhatsApp could not update the chat read state.'); }
  }, { ownerOnly:true });
  for (const [name,star] of [['starmsg',true],['unstarmsg',false]]) register(name, `${star?'Star':'Unstar'} a quoted message`, async ctx => {
    const key=ctx.quotedKey; if(!key?.id) return ctx.reply(`Reply to a message and run ${runtime.prefix}${name}.`);
    try { await sock.star(ctx.chat,[{ id:key.id, fromMe:Boolean(key.fromMe), participant:key.participant }],star); return ctx.reply(`Message ${star?'starred':'unstarred'}.`); }
    catch { return ctx.reply('WhatsApp could not update the message star.'); }
  });
  register('chatmarkread','Alias for markread',async ctx=>commands.get('markread').handler(ctx),{ownerOnly:true});
  register('chatmarkunread','Alias for markunread',async ctx=>commands.get('markunread').handler(ctx),{ownerOnly:true});

  // Additional safe group controls and administrator utilities.
  register('groupclose', 'Restrict group messages to administrators', async ctx => { try { await requireGroupAdminAndBot(ctx); await sock.groupSettingUpdate(ctx.chat, 'announcement'); return ctx.reply('Group closed: only administrators can send messages.'); } catch (error) { return safeReplyError(ctx,error); } }, { groupOnly: true, adminOnly: true });
  for (const [name,adminsOnly] of [['groupadmins',true],['groupadminlist',true],['adminlist',true],['adminstatus',true]]) register(name, 'List group administrators', async ctx => { try { const meta = await groupMeta(ctx); const admins = meta.participants.filter(p=>p.admin||p.isAdmin); return ctx.reply(admins.length ? `GROUP ADMINS (${admins.length})\n${admins.map(p=>`• @${String(p.id).split('@')[0]}`).join('\n')}` : 'No group administrators were returned.', { mentions: admins.map(p=>p.id) }); } catch (error) { return safeReplyError(ctx,error); } }, { groupOnly: true });
  for (const name of ['groupmembers','groupmemberslist']) register(name, 'List group members', async ctx => { try { const meta = await groupMeta(ctx); const members = meta.participants.slice(0,100); return ctx.reply(`GROUP MEMBERS (${meta.participants.length})\n${members.map((p,i)=>`${i+1}. @${String(p.id).split('@')[0]}${p.admin||p.isAdmin?' (admin)':''}`).join('\n')}${meta.participants.length>100?'\nList limited to 100 members.':''}`, { mentions: members.map(p=>p.id) }); } catch (error) { return safeReplyError(ctx,error); } }, { groupOnly: true });
  register('groupname', 'Change the group subject/name', async ctx => { try { await requireGroupAdminAndBot(ctx); const name=ctx.args.join(' ').trim(); if(!name||name.length>100) return ctx.reply(`Usage: ${runtime.prefix}groupname new name`); await sock.groupUpdateSubject(ctx.chat,name); return ctx.reply('Group name updated.'); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  register('groupdesc', 'Change the group description', async ctx => { try { await requireGroupAdminAndBot(ctx); const desc=ctx.args.join(' ').trim(); if(!desc||desc.length>500) return ctx.reply(`Usage: ${runtime.prefix}groupdesc new description`); await sock.groupUpdateDescription(ctx.chat,desc); return ctx.reply('Group description updated.'); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  register('groupjoinapproval', 'Enable or disable group join approval', async ctx => { try { await requireBotAdmin(ctx); const value=String(ctx.args[0]||'status').toLowerCase(); const meta=await groupMeta(ctx); if(value==='status') return ctx.reply(`Join approval: ${meta.joinApprovalMode?'ON':'OFF'}`); if(!['on','off'].includes(value)) return ctx.reply(`Usage: ${runtime.prefix}groupjoinapproval on|off`); await sock.groupJoinApprovalMode(ctx.chat,value); return ctx.reply(`Group join approval ${value.toUpperCase()}.`); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  register('adminhelp', 'Show group administrator command help', async ctx => ctx.reply(`ADMIN HELP\n${runtime.prefix}groupclose — close group messaging\n${runtime.prefix}groupopen — open group messaging\n${runtime.prefix}promote — promote a member\n${runtime.prefix}demote — demote an admin\n${runtime.prefix}warn — issue a warning\n${runtime.prefix}antilink on delete — enable link protection\n${runtime.prefix}staffadd — add internal staff role`), { groupOnly:true });
  register('groupcalendar', 'Show reminders scheduled for this group', async ctx => { const rows=await runtime.reminders?.list?.(50)||[]; const groupRows=rows.filter(r=>r.target_jid===ctx.chat); return ctx.reply(groupRows.length?`GROUP CALENDAR\n${groupRows.map(r=>`• #${r.id} — ${new Date(r.due_at).toLocaleString()} — ${r.text}`).join('\n')}`:'No reminders are scheduled for this group.'); }, { groupOnly:true });
  register('groupreport', 'Generate a group moderation and membership report', async ctx => { try { const meta=await groupMeta(ctx); const c=await readPolicy(ctx); const admins=meta.participants.filter(p=>p.admin||p.isAdmin); const log=c.activity_log||[]; return ctx.reply(`GROUP REPORT\nName: ${meta.subject||'Unnamed'}\nMembers: ${meta.participants.length}\nAdmins: ${admins.length}\nWarnings: ${Object.keys(c.warnings||{}).length}\nRecent events: ${log.length}\nAnti-link: ${c.antilink?.enabled?'ON':'OFF'}\nAnti-flood: ${c.antiflood?.enabled?'ON':'OFF'}\nAnti-raid: ${c.antiraid?.enabled?'ON':'OFF'}\nVirtual mutes: ${(c.muted_users||[]).length+Object.keys(c.muted_until||{}).length}`); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true });
  register('groupsecurity', 'Show group security and moderation settings', async ctx => { const c=await readPolicy(ctx); return ctx.reply(`GROUP SECURITY\nAnti-link: ${c.antilink?.enabled?'ON':'OFF'}\nAnti-spam: ${c.antispam?.enabled?'ON':'OFF'}\nAnti-flood: ${c.antiflood?.enabled?'ON':'OFF'}\nAnti-scam: ${c.antiscam?.enabled?'ON':'OFF'}\nAnti-raid: ${c.antiraid?.enabled?'ON':'OFF'}\nAnti-delete: ${c.antidelete?.enabled?'ON':'OFF'}\nAnti-edit: ${c.antiedit?.enabled?'ON':'OFF'}`); }, { groupOnly:true });
  for (const [alias,base] of [['groupprofile','groupinfo'],['groupstats','grouphealth'],['groupannouncement','groupnotice'],['groupdescription','groupdesc']]) register(alias, `Alias for ${base}`, async ctx => commands.get(base).handler(ctx), { groupOnly:true });
  register('groupadmincount', 'Show the number of group administrators', async ctx => { const meta=await groupMeta(ctx); return ctx.reply(`Group administrators: ${meta.participants.filter(p=>p.admin||p.isAdmin).length}`); }, { groupOnly:true });
  register('groupbackup', 'Export group metadata, members and moderation settings', async ctx => { try { await requireGroupAdminAndBot(ctx); const meta=await groupMeta(ctx); const settings=await runtime.groupSettings.getAll(ctx.chat); const payload={exported_at:new Date().toISOString(),group:{jid:ctx.chat,subject:meta.subject,desc:meta.desc,owner:meta.owner,participants:meta.participants.map(p=>({id:p.id,lid:p.lid,admin:p.admin||p.isAdmin||null}))},settings}; const buffer=Buffer.from(JSON.stringify(payload,null,2)); return sock.sendMessage(ctx.chat,{document:buffer,mimetype:'application/json',fileName:`group-backup-${Date.now()}.json`,caption:'Group metadata and moderation settings backup.'},{quoted:ctx.msg}); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });
  register('groupcover','Set a bot-side group cover image URL for dashboard and group reports',async ctx=>{const value=String(ctx.args[0]||'status');if(value==='status'){const settings=await runtime.groupSettings.getAll(ctx.chat);return ctx.reply(`Group cover: ${settings.groupcover||'Not set'}`);}if(!validImageUrl(value))return ctx.reply('Provide a public HTTPS image URL. This is a bot-side cover reference, not a native WhatsApp group cover.');try{await requireGroupAdminAndBot(ctx);await runtime.groupSettings.set(ctx.chat,'groupcover',value);return ctx.reply('Bot-side group cover reference saved.');}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('groupcategory','Set an internal category label for this group',async ctx=>{const value=ctx.args.join(' ').trim();if(!value)return ctx.reply(`Usage: ${runtime.prefix}groupcategory community|business|school|friends`);if(value.length>60)return ctx.reply('Category must be 60 characters or fewer.');try{await requireGroupAdminAndBot(ctx);await runtime.groupSettings.set(ctx.chat,'groupcategory',value);return ctx.reply(`Group category saved: ${value}`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('groupregion','Set an internal region label for this group',async ctx=>{const value=ctx.args.join(' ').trim();if(!value)return ctx.reply(`Usage: ${runtime.prefix}groupregion country or region`);if(value.length>60)return ctx.reply('Region must be 60 characters or fewer.');try{await requireGroupAdminAndBot(ctx);await runtime.groupSettings.set(ctx.chat,'groupregion',value);return ctx.reply(`Group region saved: ${value}`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});
  register('groupverification','Set the bot internal verified-group flag',async ctx=>{const value=String(ctx.args[0]||'status').toLowerCase();const settings=await runtime.groupSettings.getAll(ctx.chat);if(value==='status')return ctx.reply(`Bot verification flag: ${settings.groupverified?'VERIFIED':'NOT VERIFIED'}\nThis is an internal bot label, not an official WhatsApp badge.`);if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}groupverification on|off`);try{await requireGroupAdminAndBot(ctx);await runtime.groupSettings.set(ctx.chat,'groupverified',value==='on');return ctx.reply(`Internal group verification ${value.toUpperCase()}. This does not create an official WhatsApp verification badge.`);}catch(error){return safeReplyError(ctx,error);}}, {groupOnly:true,adminOnly:true});

  register('adminverify', 'Check current WhatsApp administrator permissions', async ctx => commands.get('admincheck').handler(ctx), { groupOnly:true });
  register('adminnotice', 'Send an administrator notice to the group', async ctx => commands.get('groupnotice').handler(ctx), { groupOnly:true, adminOnly:true });
  register('adminreport', 'Send a group administrator report', async ctx => commands.get('staffreport').handler(ctx), { groupOnly:true, adminOnly:true });
  register('adminlog', 'Show group administrator change history', async ctx => commands.get('groupadminlog').handler(ctx), { groupOnly:true });
  register('adminsettings', 'Show active group moderation settings', async ctx => commands.get('mutecentre').handler(ctx), { groupOnly:true });
  register('adminconfig', 'Show active group moderation settings', async ctx => commands.get('mutecentre').handler(ctx), { groupOnly:true });
  register('staffrole', 'Set a bot-internal staff role', async ctx => { try { await requireGroupAdminAndBot(ctx); const target=staffTarget(ctx); const role=String(ctx.args[1]||'').toLowerCase(); if(!target||!['moderator','senior','helper','support'].includes(role)) return ctx.reply(`Usage: ${runtime.prefix}staffrole @member moderator|senior|helper|support`); const staff=await staffConfig(ctx); const member=staff.find(s=>sameJid(s.jid,target)); if(!member) return ctx.reply('That member is not on the staff list.'); member.role=role; await saveStaff(ctx,staff,'role',target); return ctx.reply(`Staff role changed to ${role}.`,{mentions:[target]}); } catch(error){ return safeReplyError(ctx,error); } }, { groupOnly:true, adminOnly:true });

  // Safe chat controls; archive/clear/delete require the current message key and timestamp.
  register('pinchat', 'Pin the current chat on the paired WhatsApp account', async ctx => { try { await sock.chatModify({ pin: true }, ctx.chat); return ctx.reply('Chat pinned.'); } catch { return ctx.reply('WhatsApp could not pin this chat.'); } });
  register('unpinchat', 'Unpin the current chat', async ctx => { try { await sock.chatModify({ pin: false }, ctx.chat); return ctx.reply('Chat unpinned.'); } catch { return ctx.reply('WhatsApp could not unpin this chat.'); } });
  register('mutechat', 'Mute the current chat until manually unmuted', async ctx => { try { await sock.chatModify({ mute: -1 }, ctx.chat); return ctx.reply('Chat muted until you unmute it.'); } catch { return ctx.reply('WhatsApp could not mute this chat.'); } });
  register('unmutechat', 'Unmute the current chat', async ctx => { try { await sock.chatModify({ mute: null }, ctx.chat); return ctx.reply('Chat unmuted.'); } catch { return ctx.reply('WhatsApp could not unmute this chat.'); } });
  register('chatinfo', 'Show basic information about the current chat', async ctx => {
    if (!ctx.isGroup) return ctx.reply(`Chat: ${ctx.chat}\nType: Direct message`);
    try { const meta = await sock.groupMetadata(ctx.chat); return ctx.reply(`GROUP CHAT INFO\nName: ${meta.subject || 'Unknown'}\nMembers: ${meta.participants.length}\nOwner: ${meta.owner || 'Not available'}\nDescription: ${meta.desc || 'No description'}`); }
    catch { return ctx.reply(`Chat: ${ctx.chat}\nGroup information is temporarily unavailable.`); }
  });
  register('chatlist','Show recently active chats observed by this paired session',async ctx=>{const latest=new Map();for(const [cacheKey,row] of runtime.messageCache){const chat=cacheKey.slice(0,cacheKey.lastIndexOf(':'));if(!chat||chat==='status@broadcast'||Date.now()-row.at>7*24*60*60_000)continue;const old=latest.get(chat);if(!old||row.at>old.at)latest.set(chat,row);}const rows=[...latest.entries()].sort((a,b)=>b[1].at-a[1].at).slice(0,30);return ctx.reply(rows.length?`RECENT CHATS\n${rows.map(([jid,row],i)=>`${i+1}. ${sock.getName?.(jid)||jid} — ${jid.endsWith('@g.us')?'Group':'Direct'} — ${new Date(row.at).toLocaleString()}`).join('\n')}`:'No recent chats are cached in this runtime.');});
  register('groupinfo', 'Show group information', async ctx => {
    try { const meta = await groupMeta(ctx); const settings=await runtime.groupSettings.getAll(ctx.chat); return ctx.reply(`GROUP INFO\nName: ${meta.subject}\nMembers: ${meta.participants.length}\nAdmins: ${meta.participants.filter(p => p.admin || p.isAdmin).length}\nDescription: ${meta.desc || 'No description'}\nCategory: ${settings.groupcategory||'Not set'}\nRegion: ${settings.groupregion||'Not set'}\nInternal verification: ${settings.groupverified?'Verified':'Not verified'}\nInvite code: ${await sock.groupInviteCode(ctx.chat)}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  register('gcstatus', 'Show group member and administrator counts', async ctx => {
    try { const meta = await groupMeta(ctx); return ctx.reply(`Group: ${meta.subject}\nMembers: ${meta.participants.length}\nAdmins: ${meta.participants.filter(p => p.admin || p.isAdmin).length}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  register('groupmembercount', 'Count group members', async ctx => {
    try { const meta = await groupMeta(ctx); return ctx.reply(`Group members: ${meta.participants.length}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  register('groupmemberinfo', 'Show a group member role and identifier', async ctx => {
    try { const meta = await groupMeta(ctx); const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : ctx.sender); const member = meta.participants.find(p => sameJid(p.id, target) || sameJid(p.phoneNumber, target) || sameJid(p.lid, target)); if (!member) return ctx.reply('That member is not in this group.'); return ctx.reply(`MEMBER INFO\nID: ${member.id}\nPhone: ${member.phoneNumber || 'Not shared'}\nRole: ${member.admin || member.isAdmin ? 'Administrator' : 'Member'}`); }
    catch (error) { return safeReplyError(ctx, error); }
  }, { groupOnly: true });
  for (const name of ['grouplink','invite']) register(name, 'Show the current group invite link', async ctx => { try { await groupMeta(ctx); return ctx.reply(`Group invite: https://chat.whatsapp.com/${await sock.groupInviteCode(ctx.chat)}`); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('revoke', 'Revoke the current group invite link', async ctx => { try { await requireBotAdmin(ctx); await sock.groupRevokeInvite(ctx.chat); return ctx.reply(`Invite link revoked. New link: https://chat.whatsapp.com/${await sock.groupInviteCode(ctx.chat)}`); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true, adminOnly: true });
  register('admincheck', 'Check whether you are a group administrator', async ctx => { try { const meta = await groupMeta(ctx); const ids = [ctx.sender, ctx.senderAlt].filter(Boolean); const me = meta.participants.find(p => [p.id,p.lid,p.phoneNumber].some(id => ids.some(candidate => sameJid(id,candidate)))); return ctx.reply(me?.admin || me?.isAdmin || runtime.isOwner(ctx.sender) ? 'You are a group administrator.' : 'You are not a group administrator.'); } catch (error) { return safeReplyError(ctx, error); } }, { groupOnly: true });
  register('getbio', 'Fetch a WhatsApp contact About text', async ctx => { const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : ctx.chat); try { const [profile] = await sock.fetchStatus(target); return ctx.reply(profile?.status?.status ? `About: ${profile.status.status}` : 'No About text is visible for that account.'); } catch { return ctx.reply('WhatsApp could not fetch that About text.'); } });
  register('getname', 'Show the WhatsApp display name for a contact', async ctx => { const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : ctx.chat); try { const name = await sock.getName(target); return ctx.reply(`Display name: ${name || 'Not available'}\nID: ${target}`); } catch { return ctx.reply(`ID: ${target}\nDisplay name unavailable.`); } });
  register('savecontact', 'Save a WhatsApp contact to the paired account address book', async ctx => { const number = String(ctx.args[0] || '').replace(/\D/g,''); const name = ctx.args.slice(1).join(' ').trim(); if (number.length < 8 || number.length > 15 || !name || name.length > 100) return ctx.reply(`Usage: ${runtime.prefix}savecontact 2637XXXXXXXX Full Name`); try { await sock.addOrEditContact(`${number}@s.whatsapp.net`, { fullName: name, firstName: name.split(/\s+/)[0], saveOnPrimaryAddressbook: true }); return ctx.reply(`Contact saved: ${name}`); } catch { return ctx.reply('WhatsApp could not save that contact.'); } }, { ownerOnly: true });
  register('contactinfo', 'Show public WhatsApp Business profile information', async ctx => { const target = ctx.mentioned[0] || ctx.quotedSender || (ctx.args[0] ? `${ctx.args[0].replace(/\D/g,'')}@s.whatsapp.net` : ctx.chat); try { const profile = await sock.getBusinessProfile(target); return ctx.reply(profile ? `BUSINESS PROFILE\nDescription: ${profile.description || 'None'}\nCategory: ${profile.category || 'Unknown'}\nWebsite: ${(profile.website || []).join(', ') || 'None'}` : 'No public WhatsApp Business profile was found.'); } catch { return ctx.reply('Could not fetch that business profile.'); } });

  // Register every requested catalogue command. Existing implemented handlers above take precedence.
  // Unimplemented entries are deliberately honest stubs, not fake working features.
  for (const name of uniqueCommands) {
    if (commands.has(name)) continue;
    register(name, 'Registered in the EMMYHENZ V2 catalogue; feature implementation pending.', async ctx =>
      ctx.reply(`\u{1F6A7} ${runtime.prefix}${name} is registered, but its feature is not implemented yet. It will be enabled in a future module.`), { implemented: false });
  }

  const missingCatalogueCommands = uniqueCommands.filter(name => !commands.has(name));
  if (missingCatalogueCommands.length) runtime.logger?.error({ missing: missingCatalogueCommands }, 'Command catalogue registration is incomplete');
  else runtime.logger?.info?.({ catalogueCommands: uniqueCommands.length, registeredHandlers: commands.size }, 'Command registry verified');

  sock.ev.on('group-participants.update', async update => {
    try {
      const config = await moderation.settings(update.id, true);
      const action = update.action;
      if (action === 'add') {
        try {
          const enforced = await shadowEnforcement.enforceJoin(update.id, update.participants || []);
          if (enforced.length) runtime.logger.info({ group: update.id, count: enforced.length }, 'Shadow Enforcement removed restricted joiners');
        } catch (enforcementError) {
          runtime.logger.warn({ err: enforcementError, group: update.id }, 'Shadow Enforcement join check failed');
        }
      }
      const eventLog = Array.isArray(config.activity_log) ? config.activity_log : [];
      await moderation.set(update.id, 'activity_log', [...eventLog, { action, participants: update.participants || [], at: new Date().toISOString() }].slice(-100));
      if (action === 'promote' && config.antifakeadmin?.enabled) {
        await sock.sendMessage(update.id, { text: `Administrator promotion detected: ${(update.participants || []).map(p=>`@${String(p).split('@')[0]}`).join(', ')}. Please verify this change.`, mentions: update.participants || [] });
      }
      if (action === 'add' && config.antiraid?.enabled) {
        const now = Date.now(); const recent = (runtime.joinWindows.get(update.id) || []).filter(ts => now - ts < 30_000);
        recent.push(now); runtime.joinWindows.set(update.id, recent);
        const limit = Math.max(2, Math.min(Number(config.antiraid.limit) || 5, 30));
        if (recent.length >= limit) {
          const raidAction = config.antiraid.action || 'warn';
          if (raidAction === 'kick') await sock.groupParticipantsUpdate(update.id, update.participants || [], 'remove');
          if (raidAction === 'lock') await sock.groupSettingUpdate(update.id, 'announcement');
          await sock.sendMessage(update.id, { text: `Anti-raid alert: ${recent.length} members joined within 30 seconds. Action: ${raidAction}.` });
          runtime.joinWindows.set(update.id, []);
        }
      }
      if (action === 'remove' && config.antileaveflood?.enabled) {
        const now = Date.now(); const recent = (runtime.leaveWindows?.get(update.id) || []).filter(ts => now - ts < 30_000);
        recent.push(now); runtime.leaveWindows ||= new Map(); runtime.leaveWindows.set(update.id, recent);
        const limit = Math.max(2, Math.min(Number(config.antileaveflood.limit) || 5, 30));
        if (recent.length >= limit) { await sock.sendMessage(update.id, { text: `Anti-leave flood alert: ${recent.length} members left within 30 seconds.` }); runtime.leaveWindows.set(update.id, []); }
      }
      const key = action === 'add' ? 'welcome_text' : action === 'remove' ? 'goodbye_text' : null;
      const toggle = action === 'add' ? config.autowelcome : action === 'remove' ? config.autogoodbye : null;
      if (!key || !toggle?.enabled || !config[key]) return;
      const participants = update.participants || [];
      const meta = await sock.groupMetadata(update.id);
      const text = String(config[key]).replace(/\{user\}/g, participants.map(jid => `@${jid.split('@')[0]}`).join(', ')).replace(/\{group\}/g, meta.subject || 'the group');
      await sock.sendMessage(update.id, { text, mentions: participants });
    } catch (error) { runtime.logger.warn({ err: error, group: update.id }, 'Group welcome/goodbye event failed'); }
  });

  sock.ev.on('contacts.upsert', async contacts => {
    try {
      await runtime.contacts?.upsert(contacts);
      for (const contact of contacts || []) { const jid=contact.id||contact.jid; if(jid) runtime.contactCache.set(jid,{jid,phone_number:contact.phoneNumber||null,lid:contact.lid||null,full_name:contact.name||contact.fullName||contact.notify||null,notify:contact.notify||null}); }
    } catch (error) { runtime.logger.warn({err:error},'Contact upsert persistence failed'); }
  });
  sock.ev.on('contacts.update', async contacts => {
    try {
      const merged=[];
      for (const contact of contacts || []) { const jid=contact.id||contact.jid; if(!jid) continue; const previous=runtime.contactCache.get(jid)||{}; const next={...previous,...contact,id:jid}; runtime.contactCache.set(jid,next); merged.push(next);
        const oldName=String(previous.full_name||previous.name||previous.notify||'').trim(); const newName=String(contact.name||contact.fullName||contact.notify||'').trim();
        if(runtime.settings?.antiprofile&&oldName&&newName&&oldName.toLowerCase()!==newName.toLowerCase()&&process.env.OWNER_NUMBER){runtime.profileAlertRate ||= new Map();const last=runtime.profileAlertRate.get(jid)||0;if(Date.now()-last>10*60_000){runtime.profileAlertRate.set(jid,Date.now());const ownerJid=`${normalizeNumber(process.env.OWNER_NUMBER)}@s.whatsapp.net`;await sock.sendMessage(ownerJid,{text:`Contact profile name changed\nContact: ${jid}\nOld: ${oldName}\nNew: ${newName}`}).catch(()=>{});}}
      }
      await runtime.contacts?.upsert(merged);
    } catch (error) { runtime.logger.warn({err:error},'Contact update persistence failed'); }
  });
  sock.ev.on('messaging-history.set', async ({ contacts = [] }) => {
    try { await runtime.contacts?.upsert(contacts); for (const contact of contacts) { const jid=contact.id||contact.jid; if(jid) runtime.contactCache.set(jid,{jid,phone_number:contact.phoneNumber||null,lid:contact.lid||null,full_name:contact.name||contact.notify||null,notify:contact.notify||null}); } }
    catch (error) { runtime.logger.warn({err:error},'Contact history persistence failed'); }
  });

  sock.ev.on('messages.update', async updates => {
    for (const { key, update } of updates || []) {
      const chat = key?.remoteJid;
      if (!chat?.endsWith('@g.us')) continue;
      try {
        const config = await moderation.settings(chat, true);
        const edited = update?.message?.editedMessage?.message;
        if (edited && config.antiedit?.enabled) {
          const meta = await sock.groupMetadata(chat);
          const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
          const bot = meta.participants.find(p => [p.id,p.lid,p.phoneNumber].some(id => botIds.some(candidate => sameJid(id,candidate))));
          if (config.antiedit.action === 'delete' && (bot?.admin || bot?.isAdmin)) await sock.sendMessage(chat, { delete: key });
          else await sock.sendMessage(chat, { text: `An edited message was detected. Message ID: ${key.id}` });
        }
        const protocol = update?.message?.protocolMessage;
        if (protocol && config.antidelete?.enabled) {
          const baileys = await import('@whiskeysockets/baileys').catch(() => null);
          const revokeType = baileys?.proto?.Message?.ProtocolMessage?.Type?.REVOKE ?? 0;
          if (protocol.type === revokeType) {
            const deletedKey = protocol.key;
            const cached = deletedKey?.id ? runtime.messageCache.get(`${chat}:${deletedKey.id}`) : null;
            const original = cached?.message?.message || {}; const originalText = original.conversation || original.extendedTextMessage?.text || original.imageMessage?.caption || original.videoMessage?.caption || original.documentMessage?.caption || '';
            const actor = key.participant || key.remoteJid;
            await sock.sendMessage(chat, { text: `A message was deleted for everyone by @${String(actor).split('@')[0]}.\n${originalText ? `Cached text: ${originalText.slice(0,1500)}` : 'The original text/media is not available in the recent cache.'}`, mentions: [actor] });
            if (deletedKey?.id) runtime.messageCache.delete(`${chat}:${deletedKey.id}`);
          }
        }
      } catch (error) { runtime.logger.warn({ err: error, chat, messageId: key?.id }, 'Message edit/delete monitoring failed'); }
    }
  });

  sock.ev.on('groups.update', async updates => {
    for (const update of updates || []) {
      try {
        if (!update.id) continue;
        const metaConfig = await moderation.settings(update.id, true);
        if (metaConfig.antimetadata?.enabled && (update.subject !== undefined || update.desc !== undefined)) await sock.sendMessage(update.id, { text: `Group metadata changed${update.subject !== undefined ? `\nNew subject: ${update.subject}` : ''}${update.desc !== undefined ? '\nDescription updated.' : ''}\nPlease verify this change.` });
        const config = await moderation.settings(update.id, true);
        const log = Array.isArray(config.activity_log) ? config.activity_log : [];
        await moderation.set(update.id, 'activity_log', [...log, { action: 'group_update', changes: Object.keys(update).filter(k => k !== 'id'), at: new Date().toISOString() }].slice(-100));
      } catch (error) { runtime.logger.warn({ err: error, group: update.id }, 'Group change log failed'); }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      const cacheKey = msg.key?.remoteJid && msg.key?.id ? `${msg.key.remoteJid}:${msg.key.id}` : null;
      if (cacheKey && msg.message) {
        runtime.messageCache.set(cacheKey, { message: msg, at: Date.now() });
        while (runtime.messageCache.size > 1000) runtime.messageCache.delete(runtime.messageCache.keys().next().value);
        for (const [key, value] of runtime.messageCache) if (Date.now() - value.at > 24 * 60 * 60_000) runtime.messageCache.delete(key);
      }
      try {
        if (!msg.message || msg.key.fromMe) continue;
        const chat = msg.key.remoteJid;
        if (chat === 'status@broadcast') {
          const statusContent=msg.message?.imageMessage?'image':msg.message?.videoMessage?'video':msg.message?.audioMessage?'audio':msg.message?.extendedTextMessage||msg.message?.conversation?'text':'other';
          const statusRow={id:msg.key.id,sender:msg.key.participant||msg.key.remoteJid,kind:statusContent,message:msg,at:Date.now()};
          runtime.statusCache.set(msg.key.id,statusRow); runtime.statusCache.set(`status@broadcast:${msg.key.id}`,statusRow);
          while(runtime.statusCache.size>200) runtime.statusCache.delete(runtime.statusCache.keys().next().value);
          for(const [key,value] of runtime.statusCache) if(Date.now()-value.at>24*60*60_000) runtime.statusCache.delete(key);
          if(runtime.settings?.autoreadstatus) await sock.readMessages([msg.key]).catch(()=>{});
          continue;
        }
        if (!chat) continue;
        const mediaContent = unwrapMediaMessage(msg.message);
        if (runtime.settings?.autosticker && mediaContent.imageMessage && runtime.makeStickerFromMessage) {
          runtime.autoStickerRate ||= []; const now=Date.now(); runtime.autoStickerRate=runtime.autoStickerRate.filter(ts=>now-ts<60_000);
          if(runtime.autoStickerRate.length<10){runtime.autoStickerRate.push(now);try{await runtime.makeStickerFromMessage(msg,chat);}catch(error){runtime.logger.warn({err:error},'Auto-sticker conversion failed');}}
        }
        const content = messageText(msg.message);
        if (runtime.settings?.autoread) await sock.readMessages([msg.key]).catch(() => {});
        if (!content.startsWith(runtime.prefix) && runtime.settings?.autoreply?.enabled) {
          const replyText = runtime.settings.autoreply.text;
          if (replyText && !chat.endsWith('@g.us')) await sock.sendMessage(chat, { text: replyText }, { quoted: msg });
        }
        if (chat.endsWith('@g.us')) {
          const shadowRestricted = await shadowEnforcement.enforceMessage(chat, msg);
          if (shadowRestricted) continue;
          const moderated = await moderation.handle(msg, content);
          if (moderated) continue;
        } else if (await handleDirectMessage(msg, content)) continue;
        if (!content.startsWith(runtime.prefix)) continue;
        const [raw, ...args] = content.slice(runtime.prefix.length).trim().split(/\s+/);
        const name = (raw || '').toLowerCase();
        const command = commands.get(name);
        if (!command) continue;
        if (runtime.mode === 'private' && !runtime.isOwner(msg.key.participantAlt || msg.key.participant || chat)) continue;

        const isGroup = chat.endsWith('@g.us');
        const senderAlt = msg.key.participant;
        const sender = msg.key.participantAlt || msg.key.participant || chat;
        const owner = runtime.isOwner(sender) || runtime.isOwner(senderAlt);
        const meta = isGroup ? await sock.groupMetadata(chat) : null;
        const senderIds = [msg.key.participantAlt, msg.key.participant].filter(Boolean);
        const senderNumber = String(sender || '').split('@')[0].split(':')[0];
        const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean);
        const senderRecord = meta?.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => senderIds.some(candidate => sameJid(id, candidate))) || String(p.id || '').split('@')[0].split(':')[0] === senderNumber);
        const botRecord = meta?.participants.find(p => [p.id, p.lid, p.phoneNumber].some(id => botIds.some(candidate => sameJid(id, candidate))));
        const isAdmin = Boolean(senderRecord?.admin || senderRecord?.isAdmin || owner);
        const botAdmin = Boolean(botRecord?.admin || botRecord?.isAdmin);
        if (command.developerOnly && !runtime.isDeveloper?.(sender)) return sock.sendMessage(chat, { text: 'Developer-only command.' }, { quoted: msg });
        if (command.ownerOnly && !owner) return sock.sendMessage(chat, { text: 'Owner-only command.' }, { quoted: msg });
        if (command.vipOnly && !owner) {
          const vipSession = await vipStore.isVip(sender);
          if (!vipSession) return sock.sendMessage(chat, { text: `🔒 VIP access required. Ask the bot owner for a personal passcode, then redeem it with ${runtime.prefix}vip <passcode>.` }, { quoted: msg });
        }
        if (command.groupOnly && !isGroup) return sock.sendMessage(chat, { text: 'Group-only command.' }, { quoted: msg });
        if (command.adminOnly && !isGroup) return sock.sendMessage(chat, { text: 'This command only works in groups.' }, { quoted: msg });
        if (command.adminOnly && !isAdmin) return sock.sendMessage(chat, { text: 'Group-admin command.' }, { quoted: msg });
        if (command.adminOnly && !botAdmin && ['promote','demote','kick','remove','unpromote','tagall'].includes(name)) return sock.sendMessage(chat, { text: 'Please make the bot a group admin first.' }, { quoted: msg });

        const quoted = msg.message.extendedTextMessage?.contextInfo;
        const ctx = {
          msg, chat, sender, args, command: name, isGroup, mentioned: quoted?.mentionedJid || [],
          quotedSender: quoted?.participant, quotedKey: quoted?.stanzaId ? { remoteJid: quoted.remoteJid || chat, id: quoted.stanzaId, participant: quoted.participant, fromMe: Boolean(quoted.fromMe) } : null, quotedMessage: quoted?.quotedMessage || null, senderAlt, pushName: msg.pushName || msg.verifiedBizName || null,
          reply: (text, extra = {}) => sock.sendMessage(chat, { text, ...extra }, { quoted: msg })
        };
        if (runtime.settings?.autotyping) await sock.sendPresenceUpdate('composing', chat).catch(() => {});
        try { await command.handler(ctx); }
        finally { if (runtime.settings?.autotyping) await sock.sendPresenceUpdate('paused', chat).catch(() => {}); }
      } catch (error) {
        runtime.logger.error({ err: error }, 'Command handler failed');
        const chat = msg.key.remoteJid;
        if (chat) await sock.sendMessage(chat, { text: 'Something went wrong while running that command.' }, { quoted: msg }).catch(() => {});
      }
    }
  });
  return commands;
}
module.exports = { install };
