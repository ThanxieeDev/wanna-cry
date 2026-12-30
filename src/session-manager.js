'use strict';
const { requestConfiguredPairingCode } = require('./pairing-code');

const crypto = require('node:crypto');
const pino = require('pino');
let baileysPromise;
const loadBaileys = () => (baileysPromise ||= import('@whiskeysockets/baileys'));
const { createSupabaseAuthState } = require('./storage/supabase-auth');
const { createSessionStore, sessionIdForNumber } = require('./storage/session-store');
const { createGroupSettingsStore } = require('./storage/group-settings');
const { createReminderStore } = require('./storage/reminder-store');
const { createContactStore } = require('./storage/contact-store');
const { createObjectStorage } = require('./storage/object-storage');
const { createStickerPackStore } = require('./storage/sticker-pack-store');
const { install } = require('./commands');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const instanceId = `${process.env.RENDER_INSTANCE_ID || 'local'}_${crypto.randomUUID()}`;
const sessions = new Map();
const store = createSessionStore();
const objectStorage = createObjectStorage({ logger: logger.child({ module: 'object-storage' }) });
const prefix = process.env.PREFIX || '.';
const ownerNumber = String(process.env.OWNER_NUMBER || '').replace(/\D/g, '');
const leaseSeconds = 90;
const maxSessions = Math.max(1, Math.min(Number(process.env.MAX_SESSIONS) || 2, 50));

function normalizePhone(value) {
  const number = String(value || '').replace(/\D/g, '');
  if (number.length < 8 || number.length > 15) throw new Error('Enter a valid international WhatsApp number (8–15 digits, country code included).');
  return number;
}
function publicSession(session) {
  return {
    sessionId: session.sessionId,
    phoneNumber: session.phoneNumber,
    status: session.status,
    connected: session.status === 'online',
    connectedAt: session.connectedAt || null,
    lastSeenAt: session.lastSeenAt || null
  };
}

async function openSession(phoneNumber, { requestCode = false } = {}) {
  const sessionId = sessionIdForNumber(phoneNumber);
  const saved = await store.get(sessionId);
  if (requestCode && saved && !['removed', 'logged_out'].includes(saved.status)) {
    throw new Error('This number already has a registered session. Use the existing session or disconnect it before pairing again.');
  }
  if (sessions.has(sessionId)) {
    const existing = sessions.get(sessionId);
    if (requestCode && existing.status === 'pairing' && existing.pairingPromise) return { sessionId, pairingCode: await existing.pairingPromise };
    if (existing.status === 'online') return { sessionId, connected: true };
    throw new Error('This WhatsApp session is already being started. Please wait and refresh its status.');
  }
  if (sessions.size >= maxSessions) throw new Error(`This bot host has reached its ${maxSessions}-session capacity. Increase MAX_SESSIONS or add another worker before pairing more accounts.`);
  // A distinct lease owner per open attempt also prevents two concurrent
  // requests inside the same Node process from claiming the same session.
  const leaseOwnerId = `${instanceId}:${crypto.randomUUID()}`;
  const claimed = await store.claim(sessionId, leaseOwnerId, leaseSeconds);
  if (!claimed) throw new Error('This WhatsApp account is active on another bot host. Stop it there before reconnecting; duplicate sessions are blocked.');

  let auth, state, baileys, savedSettings;
  try {
    baileys = await loadBaileys();
    auth = await createSupabaseAuthState({ sessionId });
    if (saved && ['removed', 'logged_out'].includes(saved.status) && requestCode) await auth.clear();
    state = await auth.init();
    savedSettings = await store.getSettings(sessionId);
  } catch (error) {
    await store.release(sessionId, leaseOwnerId).catch(() => {});
    throw error;
  }
  const entry = {
    sessionId, phoneNumber, auth, socket: null, leaseOwnerId, status: requestCode ? 'pairing' : 'connecting',
    connectedAt: null, lastSeenAt: new Date().toISOString(), reconnectTimer: null,
    leaseTimer: null, pairingExpiryTimer: null, pairingPromise: null, stopped: false
  };
  sessions.set(sessionId, entry);
  try {
    await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: entry.status, last_seen_at: entry.lastSeenAt, ...(!saved ? { created_at: entry.lastSeenAt } : {}), ...(requestCode && saved && ['removed', 'logged_out'].includes(saved.status) ? { owner_user_id: null, claim_token_hash: null, claim_token_expires_at: null, claimed_at: null } : {}) });
  } catch (error) {
    sessions.delete(sessionId);
    await store.release(sessionId, leaseOwnerId).catch(() => {});
    throw error;
  }

  let resolvePairing, rejectPairing;
  if (requestCode) entry.pairingPromise = new Promise((resolve, reject) => { resolvePairing = resolve; rejectPairing = reject; });
  const runtime = {
    prefix: typeof savedSettings.prefix === 'string' ? savedSettings.prefix : prefix,
    mode: savedSettings.mode === 'private' ? 'private' : 'public',
    settings: savedSettings,
    async setSetting(name, value) {
      await store.setSetting(sessionId, name, value);
      this.settings[name] = value;
      if (name === 'prefix') this.prefix = value;
      if (name === 'mode') this.mode = value;
    },
    logger: logger.child({ sessionId }), sessionId, phoneNumber,
    databaseCheck: () => store.get(sessionId),
    groupSettings: createGroupSettingsStore(sessionId),
    reminders: createReminderStore(sessionId),
    contacts: createContactStore(sessionId),
    storage: objectStorage,
    stickerPacks: createStickerPackStore(sessionId),
    isOwner(jid) {
      const sender = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      return Boolean(sender && (sender === phoneNumber || (ownerNumber && sender === ownerNumber)));
    },
    isDeveloper(jid) {
      const sender = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      return Boolean(ownerNumber && sender === ownerNumber);
    }
  };

  const connect = async () => {
    const { default: makeWASocket, Browsers, makeCacheableSignalKeyStore } = baileys;
    const sock = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger.child({ module: 'auth-cache', sessionId })) },
      logger: logger.child({ module: 'baileys', sessionId }),
      browser: Browsers.macOS('Chrome'), printQRInTerminal: false,
      markOnlineOnConnect: false, syncFullHistory: false
    });
    entry.socket = sock;
    install(sock, runtime);
    sock.ev.on('creds.update', () => auth.saveCreds().catch(err => logger.error({ err, sessionId }, 'Auth save failed')));
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr && requestCode && resolvePairing) {
        try {
          const code = await requestConfiguredPairingCode(sock, phoneNumber);
          resolvePairing(code);
          resolvePairing = null;
          entry.status = 'pairing';
          // Do not leave abandoned, unclaimed pairing sockets occupying a
          // session lease forever. The user can request a fresh code later.
          entry.pairingExpiryTimer = setTimeout(() => {
            if (entry.status !== 'online' && !entry.stopped) {
              stopSession(sessionId, true).catch(err => logger.error({ err, sessionId }, 'Expired pairing cleanup failed'));
            }
          }, 5 * 60_000);
          entry.pairingExpiryTimer.unref?.();
          await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: 'pairing', last_seen_at: new Date().toISOString() });
        } catch (error) {
          rejectPairing?.(error); rejectPairing = null;
          logger.error({ err: error, sessionId }, 'Pairing code request failed');
        }
      }
      if (connection === 'open') {
        clearTimeout(entry.pairingExpiryTimer);
        entry.pairingExpiryTimer = null;
        entry.status = 'online'; entry.connectedAt = new Date().toISOString(); entry.lastSeenAt = entry.connectedAt;
        await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: 'online', connected_at: entry.connectedAt, last_seen_at: entry.lastSeenAt });
        logger.info({ sessionId }, 'WhatsApp session connected');
      }
      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        entry.status = statusCode === baileys.DisconnectReason.loggedOut ? 'logged_out' : (entry.stopped ? (entry.targetStatus || 'paused') : 'offline');
        await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: entry.status, disconnected_at: new Date().toISOString(), last_seen_at: new Date().toISOString() }).catch(err => logger.error({ err, sessionId }, 'Could not update session state'));
        if (statusCode === baileys.DisconnectReason.loggedOut || entry.stopped) {
          clearInterval(entry.leaseTimer); clearInterval(entry.reminderTimer); sessions.delete(sessionId);
          await store.release(sessionId, leaseOwnerId).catch(err => logger.error({ err, sessionId }, 'Lease release failed'));
        } else if (!entry.reconnectTimer) {
          entry.reconnectTimer = setTimeout(async () => {
            entry.reconnectTimer = null;
            try {
              const leaseOk = await store.renew(sessionId, entry.leaseOwnerId);
              if (!leaseOk) throw new Error('Session lease was lost; refusing to reconnect on this host.');
              await connect();
            } catch (error) { logger.error({ err: error, sessionId }, 'Session reconnect failed'); }
          }, 5000);
          entry.reconnectTimer.unref?.();
        }
      }
    });
  };

  try {
    await connect();
    entry.leaseTimer = setInterval(async () => {
      try {
        const ok = await store.renew(sessionId, entry.leaseOwnerId);
        if (!ok) {
          entry.stopped = true; entry.targetStatus = 'lease_lost'; clearInterval(entry.leaseTimer); clearInterval(entry.reminderTimer); clearTimeout(entry.reconnectTimer);
          try { entry.socket?.end(undefined); } catch {}
          entry.status = 'lease_lost'; sessions.delete(sessionId);
          logger.error({ sessionId }, 'Session lease lost; socket stopped to prevent duplicate account activity');
        } else {
          entry.lastSeenAt = new Date().toISOString();
          await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: entry.status, last_seen_at: entry.lastSeenAt });
        }
      } catch (error) {
        // Fail closed: if lease ownership cannot be verified, this host must stop
        // the socket rather than risk the same WhatsApp account running elsewhere.
        entry.stopped = true; entry.targetStatus = 'lease_lost'; entry.status = 'lease_lost';
        clearInterval(entry.leaseTimer); clearInterval(entry.reminderTimer); clearTimeout(entry.reconnectTimer);
        try { entry.socket?.end(undefined); } catch {}
        sessions.delete(sessionId);
        logger.error({ err: error, sessionId }, 'Session lease heartbeat failed; socket stopped for duplicate-session safety');
      }
    }, 30_000);
    entry.leaseTimer.unref?.();
    entry.reminderTimer = setInterval(async () => {
      try {
        const due = await runtime.reminders.claimDue(10);
        for (const reminder of due) {
          try {
            await entry.socket.sendMessage(reminder.target_jid, { text: `⏰ REMINDER\n${reminder.reminder_text}` });
            await runtime.reminders.markSent(reminder.id);
          } catch (error) {
            await runtime.reminders.markFailed(reminder.id, error.message).catch(markError => logger.error({ err: markError, sessionId, reminderId: reminder.id }, 'Reminder retry update failed'));
          }
        }
      } catch (error) { logger.error({ err: error, sessionId }, 'Reminder worker failed'); }
    }, 15_000);
    entry.reminderTimer.unref?.();
    if (requestCode) {
      const pairingCode = await Promise.race([
        entry.pairingPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('WhatsApp did not provide a pairing code. Retry in a moment.')), 45_000))
      ]);
      return { sessionId, pairingCode };
    }
    return { sessionId, connecting: true };
  } catch (error) {
    entry.stopped = true; entry.targetStatus = requestCode ? 'removed' : 'offline'; entry.status = entry.targetStatus;
    clearInterval(entry.leaseTimer); clearInterval(entry.reminderTimer); clearTimeout(entry.reconnectTimer); clearTimeout(entry.pairingExpiryTimer); sessions.delete(sessionId);
    try { entry.socket?.end(undefined); } catch {}
    await store.upsert({ session_id: sessionId, phone_number: phoneNumber, status: requestCode ? 'removed' : 'offline', disconnected_at: new Date().toISOString(), last_seen_at: new Date().toISOString() }).catch(() => {});
    await store.release(sessionId, leaseOwnerId).catch(() => {});
    throw error;
  }
}

async function startPairing(phone) { return openSession(normalizePhone(phone), { requestCode: true }); }
async function restoreSessions() {
  const saved = await store.list();
  for (const row of saved) {
    if (row.status === 'pairing') {
      // A pairing code is transient. After a host restart the old code cannot
      // be delivered again, so expire the abandoned attempt and require a fresh code.
      try {
        await store.expirePairing(row.session_id);
        const auth = await createSupabaseAuthState({ sessionId: row.session_id });
        await auth.clear();
      } catch (error) { logger.warn({ err: error, sessionId: row.session_id }, 'Could not clean abandoned pairing session'); }
      continue;
    }
    if (!['online', 'connecting', 'offline'].includes(row.status)) continue;
    let restored = false;
    for (let attempt = 1; attempt <= 4 && !restored; attempt += 1) {
      try { await openSession(row.phone_number, { requestCode: false }); restored = true; }
      catch (error) {
        if (String(error?.message || '').includes('reached its') && String(error?.message || '').includes('capacity')) {
          await store.upsert({ session_id: row.session_id, phone_number: row.phone_number, status: 'paused', last_seen_at: new Date().toISOString() }).catch(() => {});
          logger.warn({ sessionId: row.session_id, capacity: maxSessions }, 'Saved session paused because this host is at capacity');
          break;
        }
        if (attempt === 4 || !String(error.message).includes('active on another bot host')) {
          logger.warn({ err: error, sessionId: row.session_id, attempt }, 'Saved WhatsApp session not restored');
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 30_000));
      }
    }
  }
}
async function recoverOrphanedSessions() {
  const rows = await store.list();
  const candidates = rows.filter(row => ['online','connecting','offline'].includes(row.status) && !sessions.has(row.session_id));
  let recovered = 0;
  for (const row of candidates) {
    if (sessions.size >= maxSessions) break;
    try {
      await openSession(row.phone_number, { requestCode: false });
      recovered += 1;
    } catch (error) {
      // A live lease means another host still owns the session. Only a host
      // that can claim the expired lease may restore it.
      if (!String(error?.message || '').includes('active on another bot host') &&
          !String(error?.message || '').includes('reached its')) {
        logger.warn({ err:error, sessionId:row.session_id }, 'Orphaned session recovery attempt failed');
      }
    }
  }
  return { checked:candidates.length, recovered };
}

async function resumeSession(sessionId) {
  const saved = await store.get(sessionId);
  if (!saved || saved.status === 'removed' || saved.status === 'logged_out') throw new Error('This WhatsApp session cannot be resumed. Pair the account again.');
  if (sessions.has(sessionId)) return { success: true, alreadyRunning: true };
  await openSession(saved.phone_number, { requestCode: false });
  return { success: true };
}
async function listSessionEvents(limit) { return store.listEvents({ limit }); }
async function claimSession(sessionId, tokenHash, ownerUserId) { return store.claimSession(sessionId, tokenHash, ownerUserId); }
async function setSessionClaimToken(sessionId, tokenHash) { return store.setClaimToken(sessionId, tokenHash); }
async function listSessionsForOwner(ownerUserId) { return store.listForOwner(ownerUserId); }
async function listSessions() {
  const rows = await store.list();
  const local = new Map([...sessions.values()].map(s => [s.sessionId, publicSession(s)]));
  return rows.map(row => {
    const active = local.get(row.session_id);
    if (active) return active;
    const staleOnline = row.status === 'online' && (!row.last_seen_at || Date.now() - new Date(row.last_seen_at).getTime() > 120_000);
    const status = staleOnline ? 'offline' : row.status;
    return { sessionId: row.session_id, phoneNumber: row.phone_number, status, connected: status === 'online', connectedAt: row.connected_at || null, lastSeenAt: row.last_seen_at || null };
  });
}
async function stopSession(sessionId, remove = false, targetStatus = 'paused') {
  const entry = sessions.get(sessionId);
  if (!entry) return { success: false, local: false };
  if (entry) {
    entry.stopped = true; entry.targetStatus = remove ? 'removed' : targetStatus;
    clearInterval(entry.leaseTimer); clearInterval(entry.reminderTimer); clearTimeout(entry.reconnectTimer); clearTimeout(entry.pairingExpiryTimer);
    try { entry.socket?.end(undefined); } catch {}
    sessions.delete(sessionId);
    await store.upsert({ session_id: sessionId, phone_number: entry.phoneNumber, status: entry.targetStatus, disconnected_at: new Date().toISOString(), last_seen_at: new Date().toISOString() });
    await store.release(sessionId, entry.leaseOwnerId);
    if (remove) await entry.auth.clear();
  }
  if (remove) await store.remove(sessionId);
  return { success: true };
}
async function stopAllSessions() {
  await Promise.all([...sessions.keys()].map(id => stopSession(id, false, 'offline')));
}
async function sendMessageToNumber(number, content) {
  const normalized = normalizePhone(number);
  const entry = [...sessions.values()].find(item => item.phoneNumber === normalized && item.status === 'online' && item.socket?.user);
  if (!entry) return false;
  await entry.socket.sendMessage(`${normalized}@s.whatsapp.net`, content);
  return true;
}
function sessionSummary() {
  const values = [...sessions.values()];
  return { total: values.length, online: values.filter(s => s.status === 'online').length, offline: values.filter(s => s.status !== 'online').length, capacity: maxSessions, available: Math.max(0, maxSessions - values.length) };
}
module.exports = { startPairing, restoreSessions, recoverOrphanedSessions, resumeSession, listSessions, listSessionEvents, claimSession, setSessionClaimToken, listSessionsForOwner, stopSession, stopAllSessions, sendMessageToNumber, sessionSummary, normalizePhone, sessionIdForNumber };
