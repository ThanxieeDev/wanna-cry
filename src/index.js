'use strict';
require('dotenv').config();
const express = require('express');
const pino = require('pino');
const { createClient } = require('@supabase/supabase-js');
const { restoreSessions, recoverOrphanedSessions, startPairing, resumeSession, listSessions, listSessionEvents, claimSession, setSessionClaimToken, listSessionsForOwner, stopSession, stopAllSessions, sendMessageToNumber, sessionSummary } = require('./session-manager');
const { createVipStore } = require('./storage/vip-security');
const { createServerRegistry } = require('./server-registry');
const { normalizePhoneNumber, listCountries } = require('./country');
const { requestAIResponse, isAIConfigured, getAIConfig } = require('./ai-provider');
const vipStore = createVipStore();
const authVerifier = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ownerUserIds = new Set(String(process.env.OWNER_AUTH_USER_IDS || '')
  .split(',').map(value => value.trim().toLowerCase())
  .filter(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)));
if (process.env.OWNER_AUTH_USER_IDS && ownerUserIds.size === 0) {
  throw new Error('OWNER_AUTH_USER_IDS must contain valid Supabase Auth user UUID(s).');
}

const app = express();
app.use(express.json({ limit: '16kb' }));
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const serverRegistry = createServerRegistry({ logger: logger.child({ module: 'server-registry' }) });
app.disable('x-powered-by');
app.set('trust proxy', 1);
// Baseline API security headers. Dashboard access still requires a verified
// Supabase JWT; these headers reduce browser-side attack surface.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
const allowedDashboardOrigins = String(process.env.DASHBOARD_ORIGIN || '').split(',').map(v => v.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && allowedDashboardOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(origin && allowedDashboardOrigins.includes(origin) ? 204 : 403);
  next();
});
app.get('/', (_req, res) => res.json({ name: 'WANNA-CRY THANXIEE', service: 'WhatsApp bot', status: 'running' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok', service: 'WANNA-CRY THANXIEE', serverId: serverRegistry.serverId, region: serverRegistry.region, sessions: sessionSummary(), uptimeSeconds: Math.floor(process.uptime()) }));
app.get('/api/countries', (_req, res) => res.json({ countries: listCountries() }));
function validClusterSecret(req) {
  const expected=String(process.env.BOT_CLUSTER_SECRET||''), supplied=String(req.get('authorization')||'').replace(/^Bearer\s+/i,'');
  if(!expected||!supplied)return false;const a=Buffer.from(expected),b=Buffer.from(supplied);
  return a.length===b.length&&require('node:crypto').timingSafeEqual(a,b);
}
app.post('/internal/pairing/start', async (req,res)=>{
  if(!validClusterSecret(req))return res.status(401).json({error:'Cluster authentication required.'});
  try{const phone=normalizePhoneNumber(req.body?.phoneNumber,req.body?.country);const result=await startPairing(phone);res.status(201).json({sessionId:result.sessionId,pairingCode:result.pairingCode,serverId:serverRegistry.serverId});}
  catch(error){res.status(409).json({error:error.message||'Remote pairing failed.'});}
});
app.post('/internal/session/stop', async (req,res)=>{
  if(!validClusterSecret(req))return res.status(401).json({error:'Cluster authentication required.'});
  try{
    const sessionId=String(req.body?.sessionId||'');
    if(!/^wa_[a-f0-9]{40}$/.test(sessionId))return res.status(400).json({error:'Invalid session identifier.'});
    const result=await stopSession(sessionId,true);
    res.json({success:Boolean(result.success)});
  }catch(error){res.status(409).json({error:error.message||'Remote session cleanup failed.'});}
});
app.get('/api/dashboard/servers', requireAuth, requireOwner, async (_req,res)=>{
  try{res.json({servers:await serverRegistry.listServers(),currentServerId:serverRegistry.serverId,registeredCapacity:serverRegistry.capacity});}
  catch(error){logger.error({err:error},'Server registry list failed');res.status(503).json({error:'Server registry temporarily unavailable.'});}
});
app.get('/api/dashboard/servers/history', requireAuth, requireOwner, async (req,res)=>{
  try{
    const limit=Math.min(Math.max(Number(req.query.limit)||100,1),500);
    const {data,error}=await authVerifier.from('bot_server_events').select('*').order('occurred_at',{ascending:false}).limit(limit);
    if(error)throw error;
    res.json({events:data||[]});
  }catch(error){logger.error({err:error},'Server history fetch failed');res.status(503).json({error:'Server history temporarily unavailable.'});}
});
app.get('/api/dashboard/servers/alerts', requireAuth, requireOwner, async (req,res)=>{
  try{
    await serverRegistry.listServers(); // mark expired heartbeats offline before reading alert events
    const limit=Math.min(Math.max(Number(req.query.limit)||100,1),500);
    const {data,error}=await authVerifier.from('bot_server_events').select('*').in('new_status',['offline','unhealthy']).order('occurred_at',{ascending:false}).limit(limit);
    if(error)throw error;
    res.json({alerts:data||[]});
  }catch(error){logger.error({err:error},'Server alerts fetch failed');res.status(503).json({error:'Server alerts temporarily unavailable.'});}
});
app.get('/api/dashboard/servers/:serverId/sessions', requireAuth, requireOwner, async (req,res)=>{
  try{
    const serverId=String(req.params.serverId||'');
    if(!/^[a-zA-Z0-9_-]{3,100}$/.test(serverId))return res.status(400).json({error:'Invalid server identifier.'});
    const {data,error}=await authVerifier.from('bot_sessions').select('session_id,phone_number,status,created_at,connected_at,last_seen_at,disconnected_at').eq('server_id',serverId).neq('status','removed').order('created_at',{ascending:false}).limit(500);
    if(error)throw error;
    res.json({sessions:data||[]});
  }catch(error){logger.error({err:error},'Server session list failed');res.status(503).json({error:'Server session list temporarily unavailable.'});}
});


async function requireAuth(req, res, next) {
  const authorization = String(req.get('authorization') || '');
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: 'Sign in to access this feature.' });
  try {
    const { data, error } = await authVerifier.auth.getUser(token);
    if (error || !data?.user) return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    req.user = data.user;
    next();
  } catch (error) {
    logger.error({ err: error }, 'Authentication verification failed');
    res.status(503).json({ error: 'Authentication service temporarily unavailable.' });
  }
}
function requireOwner(req, res, next) {
  const userId = String(req.user?.id || '').toLowerCase();
  if (!userId || !ownerUserIds.has(userId)) {
    logger.warn({ userId: userId || 'unauthenticated', path: req.path }, 'Blocked non-owner dashboard access');
    return res.status(403).json({ error: 'Owner access required.' });
  }
  next();
}

// Owner-only VIP mutations are additionally throttled to limit accidental or
// abusive passcode generation/revocation, even for an authenticated owner.
const vipMutationAttempts = new Map();
function vipMutationRateLimit(req, res, next) {
  const key = String(req.user?.id || req.ip || 'unknown');
  const now = Date.now();
  const current = vipMutationAttempts.get(key) || { count: 0, resetAt: now + 60_000 };
  if (current.resetAt <= now) { current.count = 0; current.resetAt = now + 60_000; }
  if (current.count >= 10) return res.status(429).json({ error: 'VIP management rate limit reached. Try again in one minute.' });
  current.count += 1;
  vipMutationAttempts.set(key, current);
  if (vipMutationAttempts.size > 1000) {
    for (const [id, item] of vipMutationAttempts) if (item.resetAt <= now) vipMutationAttempts.delete(id);
  }
  next();
}
// Public pairing is deliberately limited: WhatsApp ownership is verified by WhatsApp's
// own linked-device flow, while IP and phone limits prevent trivial resource abuse.
const pairingAttempts = new Map();
const pairingPhoneAttempts = new Map();
function pairingRateLimit(req, res, next) {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const now = Date.now();
  const entry = pairingAttempts.get(ip) || { count: 0, resetAt: now + 60 * 60 * 1000 };
  if (entry.resetAt <= now) { entry.count = 0; entry.resetAt = now + 60 * 60 * 1000; }
  if (entry.count >= 5) return res.status(429).json({ error: 'Pairing limit reached. Try again in about an hour.' });
  entry.count += 1; pairingAttempts.set(ip, entry);
  const phone = String(req.body?.phoneNumber || '').replace(/\D/g, '');
  if (phone.length >= 8 && phone.length <= 15) {
    const phoneEntry = pairingPhoneAttempts.get(phone) || { count: 0, resetAt: now + 24 * 60 * 60 * 1000 };
    if (phoneEntry.resetAt <= now) { phoneEntry.count = 0; phoneEntry.resetAt = now + 24 * 60 * 60 * 1000; }
    if (phoneEntry.count >= 3) return res.status(429).json({ error: 'This number has reached its pairing limit. Try again tomorrow.' });
    phoneEntry.count += 1; pairingPhoneAttempts.set(phone, phoneEntry);
  }
  if (pairingAttempts.size > 5000) for (const [key, value] of pairingAttempts) if (value.resetAt <= now) pairingAttempts.delete(key);
  if (pairingPhoneAttempts.size > 10000) for (const [key, value] of pairingPhoneAttempts) if (value.resetAt <= now) pairingPhoneAttempts.delete(key);
  next();
}
app.post('/api/pairing/start', pairingRateLimit, async (req, res) => {
  try {
    const phone = normalizePhoneNumber(req.body?.phoneNumber, req.body?.country);
    const candidates = (await serverRegistry.selectTargets().catch(error => {
      logger.warn({ err: error }, 'Server selection unavailable; trying this host');
      return [];
    })).filter(candidate => candidate.server_id === serverRegistry.serverId || Boolean(process.env.BOT_CLUSTER_SECRET));
    let result = null;
    let selectedTarget = null;
    let lastError = null;

    // Try healthy hosts in load order. If a host disappears between its
    // heartbeat and dispatch, move to the next candidate instead of failing
    // the user's pairing request immediately.
    for (const candidate of candidates) {
      try {
        if (candidate.server_id === serverRegistry.serverId) {
          result = await startPairing(phone);
        } else {
          const response = await fetch(new URL('/internal/pairing/start', candidate.base_url), {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BOT_CLUSTER_SECRET}` },
            body: JSON.stringify({ phoneNumber: phone }),
            signal: AbortSignal.timeout(60_000)
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error || `Selected server rejected pairing (${response.status}).`);
          result = payload;
        }
        selectedTarget = candidate;
        break;
      } catch (error) {
        lastError = error;
        const capacityFailure = String(error?.message || '').includes('reached its') && String(error?.message || '').includes('capacity');
        if (candidate.server_id === serverRegistry.serverId && !capacityFailure) throw error;
        logger.warn({ err: error, serverId: candidate.server_id }, 'Pairing host unavailable; trying the next healthy host');
      }
    }

    if (!result) {
      if (!candidates.length) result = await startPairing(phone);
      else throw lastError || new Error('No healthy bot server accepted this pairing. Please retry shortly.');
      selectedTarget = { server_id: serverRegistry.serverId, base_url: serverRegistry.baseUrl };
    }

    const claimToken = require('node:crypto').randomBytes(32).toString('base64url');
    const claimHash = require('node:crypto').createHash('sha256').update(claimToken).digest('hex');
    const prepared = await setSessionClaimToken(result.sessionId, claimHash);
    if (!prepared) {
      if (selectedTarget?.server_id !== serverRegistry.serverId && selectedTarget?.base_url && process.env.BOT_CLUSTER_SECRET) {
        await fetch(new URL('/internal/session/stop', selectedTarget.base_url), {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BOT_CLUSTER_SECRET}` },
          body: JSON.stringify({ sessionId: result.sessionId }),
          signal: AbortSignal.timeout(15_000)
        }).catch(cleanupError => logger.error({ err: cleanupError, sessionId: result.sessionId }, 'Remote pairing cleanup failed'));
      } else {
        await stopSession(result.sessionId, true).catch(cleanupError => logger.error({ err: cleanupError, sessionId: result.sessionId }, 'Unclaimable pairing cleanup failed'));
      }
      throw new Error('Pairing could not be securely linked to an account. Please retry.');
    }
    res.status(201).json({
      sessionId: result.sessionId,
      pairingCode: result.pairingCode,
      claimToken,
      serverId: result.serverId || selectedTarget?.server_id || serverRegistry.serverId,
      instructions: 'Open WhatsApp → Linked devices → Link a device → Link with phone number instead, then enter this code. Sign in to your dashboard to attach this session to your account.'
    });
  } catch (error) {
    logger.warn({ err: error }, 'WhatsApp pairing request failed');
    res.status(409).json({ error: error.message || 'Could not start pairing. Please retry.' });
  }
});

// Authenticated dashboard Chat Centre API. All queries are scoped to the signed-in user.
const db = authVerifier;
app.get('/api/chat/users', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q || '').replace(/[^a-z0-9 _-]/gi, '').trim().slice(0, 50);
    if (q.length < 2) return res.json({ users: [] });
    const { data, error } = await db.from('chat_profiles').select('user_id,display_name,username').or(`display_name.ilike.%${q}%,username.ilike.%${q}%`).neq('user_id', req.user.id).limit(20);
    if (error) throw error;
    res.json({ users: data || [] });
  } catch (error) { logger.error({ err: error }, 'Chat user search failed'); res.status(503).json({ error: 'User search is temporarily unavailable.' }); }
});
app.get('/api/chat/conversations', requireAuth, async (req, res) => {
  try {
    const { data: memberships, error: membershipError } = await db.from('chat_members').select('conversation_id,role,joined_at').eq('user_id', req.user.id).limit(100);
    if (membershipError) throw membershipError;
    const ids = (memberships || []).map(x => x.conversation_id);
    if (!ids.length) return res.json({ conversations: [] });
    const { data, error } = await db.from('chat_conversations').select('id,kind,title,created_at,updated_at').in('id', ids).order('updated_at', { ascending: false });
    if (error) throw error;
    const { data: peers, error: peerError } = await db.from('chat_members').select('conversation_id,user_id').in('conversation_id', ids).neq('user_id', req.user.id);
    if (peerError) throw peerError;
    const peerIds = [...new Set((peers || []).map(x => x.user_id))];
    const { data: profiles, error: profileError } = peerIds.length ? await db.from('chat_profiles').select('user_id,display_name').in('user_id', peerIds) : { data: [], error: null };
    if (profileError) throw profileError;
    const names = new Map((profiles || []).map(x => [x.user_id, x.display_name]));
    const peerByConversation = new Map((peers || []).map(x => [x.conversation_id, { userId: x.user_id, name: names.get(x.user_id) || 'THANXIEE User' }]));
    res.json({ conversations: (data || []).map(item => ({ ...item, title: item.title || peerByConversation.get(item.id)?.name || 'Conversation', peerUserId: peerByConversation.get(item.id)?.userId || null })) });
  } catch (error) { logger.error({ err: error }, 'Chat conversation list failed'); res.status(503).json({ error: 'Conversations are temporarily unavailable.' }); }
});
app.post('/api/chat/conversations', requireAuth, async (req, res) => {
  try {
    const target = String(req.body?.targetUserId || '');
    if (!/^[0-9a-f-]{36}$/i.test(target) || target === req.user.id) return res.status(400).json({ error: 'Choose a valid other user.' });
    const { data: profile, error: profileError } = await db.from('chat_profiles').select('user_id').eq('user_id', target).maybeSingle();
    if (profileError) throw profileError;
    if (!profile) return res.status(404).json({ error: 'That user could not be found.' });
    const { data: conversation, error } = await db.from('chat_conversations').insert({ kind: 'direct', created_by: req.user.id }).select('id,kind,title,created_at,updated_at').single();
    if (error) throw error;
    const { error: memberError } = await db.from('chat_members').insert([{ conversation_id: conversation.id, user_id: req.user.id, role: 'member' }, { conversation_id: conversation.id, user_id: target, role: 'member' }]);
    if (memberError) throw memberError;
    res.status(201).json({ conversation });
  } catch (error) { logger.error({ err: error }, 'Chat conversation creation failed'); res.status(503).json({ error: 'Could not create the conversation.' }); }
});
app.get('/api/chat/conversations/:id/messages', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '');
    const { data: member, error: memberError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', id).eq('user_id', req.user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { data, error } = await db.from('chat_messages').select('id,conversation_id,sender_id,body,message_type,reply_to,forwarded_from,mentions,edited_at,deleted_at,created_at,poll:chat_polls(id,question,options,closes_at),receipts:chat_message_receipts(user_id,status)').eq('conversation_id', id).order('created_at', { ascending: true }).limit(200);
    if (error) throw error;
    res.json({ messages: data || [] });
  } catch (error) { logger.error({ err: error }, 'Chat messages fetch failed'); res.status(503).json({ error: 'Messages are temporarily unavailable.' }); }
});
app.post('/api/chat/conversations/:id/messages', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || ''), body = String(req.body?.body || '').trim();
    if (!body || body.length > 10000) return res.status(400).json({ error: 'Message must contain 1–10,000 characters.' });
    const { data: member, error: memberError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', id).eq('user_id', req.user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const mentions = Array.isArray(req.body?.mentions) ? req.body.mentions.filter(x => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20) : [];
    const replyTo = req.body?.replyTo || null, forwardedFrom = req.body?.forwardedFrom || null;
    for (const referenceId of [replyTo, forwardedFrom].filter(Boolean)) {
      const { data: reference, error: referenceError } = await db.from('chat_messages').select('id,conversation_id').eq('id', referenceId).maybeSingle();
      if (referenceError) throw referenceError;
      if (!reference) return res.status(404).json({ error: 'Referenced message was not found.' });
      if (replyTo && referenceId === replyTo && reference.conversation_id !== id) return res.status(400).json({ error: 'Replies must reference a message in this conversation.' });
      const { data: sourceMembership, error: sourceMembershipError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', reference.conversation_id).eq('user_id', req.user.id).maybeSingle();
      if (sourceMembershipError) throw sourceMembershipError;
      if (!sourceMembership) return res.status(403).json({ error: 'You cannot reference a message outside your conversations.' });
    }
    const { data, error } = await db.from('chat_messages').insert({ conversation_id: id, sender_id: req.user.id, body, message_type: 'text', reply_to: replyTo, forwarded_from: forwardedFrom, mentions }).select('*').single();
    if (error) throw error;
    await db.from('chat_message_receipts').upsert({ message_id: data.id, user_id: req.user.id, status: 'sent', updated_at: new Date().toISOString() });
    await db.from('chat_conversations').update({ updated_at: new Date().toISOString() }).eq('id', id);
    res.status(201).json({ message: data, status: 'sent' });
  } catch (error) { logger.error({ err: error }, 'Chat message send failed'); res.status(503).json({ error: 'Message could not be sent.' }); }
});

app.post('/api/chat/conversations/:id/polls', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || ''), question = String(req.body?.question || '').trim();
    const options = Array.isArray(req.body?.options) ? [...new Set(req.body.options.map(x => String(x).trim()).filter(Boolean))].slice(0, 10) : [];
    if (!question || question.length > 500 || options.length < 2) return res.status(400).json({ error: 'A poll needs a question and 2–10 distinct options.' });
    const { data: member, error: memberError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', id).eq('user_id', req.user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { data: message, error: messageError } = await db.from('chat_messages').insert({ conversation_id: id, sender_id: req.user.id, body: question, message_type: 'poll' }).select('*').single();
    if (messageError) throw messageError;
    const { data: poll, error: pollError } = await db.from('chat_polls').insert({ message_id: message.id, question, options, closes_at: req.body?.closesAt || null }).select('*').single();
    if (pollError) throw pollError;
    await db.from('chat_message_receipts').upsert({ message_id: message.id, user_id: req.user.id, status: 'sent' });
    res.status(201).json({ message: { ...message, poll }, poll });
  } catch (error) { logger.error({ err: error }, 'Chat poll creation failed'); res.status(503).json({ error: 'Poll could not be created.' }); }
});
app.post('/api/chat/polls/:id/vote', requireAuth, async (req, res) => {
  try {
    const optionIndex = Number(req.body?.optionIndex);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 9) return res.status(400).json({ error: 'Choose a valid poll option.' });
    const { data: poll, error: pollError } = await db.from('chat_polls').select('id,options,closes_at,message:chat_messages!inner(conversation_id)').eq('id', req.params.id).maybeSingle();
    if (pollError) throw pollError;
    if (!poll || optionIndex >= poll.options.length) return res.status(404).json({ error: 'Poll or option not found.' });
    if (poll.closes_at && new Date(poll.closes_at) <= new Date()) return res.status(409).json({ error: 'This poll is closed.' });
    const conversationId = poll.message.conversation_id;
    const { data: member, error: memberError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', conversationId).eq('user_id', req.user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { error } = await db.from('chat_poll_votes').upsert({ poll_id: poll.id, user_id: req.user.id, option_index: optionIndex }, { onConflict: 'poll_id,user_id' });
    if (error) throw error;
    const { data: votes, error: voteError } = await db.from('chat_poll_votes').select('option_index').eq('poll_id', poll.id);
    if (voteError) throw voteError;
    const counts = poll.options.map((option, index) => ({ option, votes: (votes || []).filter(v => v.option_index === index).length }));
    res.json({ counts });
  } catch (error) { logger.error({ err: error }, 'Chat poll vote failed'); res.status(503).json({ error: 'Your vote could not be saved.' }); }
});
app.post('/api/chat/messages/:id/read', requireAuth, async (req, res) => {
  try {
    const { data: message, error: messageError } = await db.from('chat_messages').select('id,conversation_id').eq('id', req.params.id).maybeSingle();
    if (messageError) throw messageError;
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    const { data: member, error: memberError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', message.conversation_id).eq('user_id', req.user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { error } = await db.from('chat_message_receipts').upsert({ message_id: message.id, user_id: req.user.id, status: 'read', updated_at: new Date().toISOString() }, { onConflict: 'message_id,user_id' });
    if (error) throw error;
    res.json({ success: true, status: 'read' });
  } catch (error) { logger.error({ err: error }, 'Chat read receipt failed'); res.status(503).json({ error: 'Read receipt could not be updated.' }); }
});

app.patch('/api/chat/messages/:id', requireAuth, async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim();
    if (!body || body.length > 10000) return res.status(400).json({ error: 'Message must contain 1–10,000 characters.' });
    const { data: existing, error: existingError } = await db.from('chat_messages').select('id,conversation_id').eq('id', req.params.id).eq('sender_id', req.user.id).maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return res.status(404).json({ error: 'Message not found or you cannot edit it.' });
    const { data: membership, error: membershipError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', existing.conversation_id).eq('user_id', req.user.id).maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { data, error } = await db.from('chat_messages').update({ body, edited_at: new Date().toISOString() }).eq('id', req.params.id).eq('sender_id', req.user.id).is('deleted_at', null).select('*').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Message not found or you cannot edit it.' });
    res.json({ message: data });
  } catch (error) { logger.error({ err: error }, 'Chat message edit failed'); res.status(503).json({ error: 'Message could not be edited.' }); }
});
app.delete('/api/chat/messages/:id', requireAuth, async (req, res) => {
  try {
    const { data: existing, error: existingError } = await db.from('chat_messages').select('id,conversation_id').eq('id', req.params.id).eq('sender_id', req.user.id).maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return res.status(404).json({ error: 'Message not found or you cannot delete it.' });
    const { data: membership, error: membershipError } = await db.from('chat_members').select('conversation_id').eq('conversation_id', existing.conversation_id).eq('user_id', req.user.id).maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) return res.status(403).json({ error: 'You are not a member of this conversation.' });
    const { data, error } = await db.from('chat_messages').update({ body: 'This message was deleted.', deleted_at: new Date().toISOString() }).eq('id', req.params.id).eq('sender_id', req.user.id).is('deleted_at', null).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Message not found or you cannot delete it.' });
    res.json({ success: true });
  } catch (error) { logger.error({ err: error }, 'Chat message delete failed'); res.status(503).json({ error: 'Message could not be deleted.' }); }
});
const assistantRateLimits = new Map();
app.post('/api/chat/assistant', requireAuth, async (req, res) => {
  const question = String(req.body?.message || '').trim().slice(0, 4000);
  if (!question) return res.status(400).json({ error: 'Enter a question.' });
  if (!isAIConfigured()) return res.status(503).json({ error: 'The AI assistant is not configured yet. Add AI_API_KEY and AI_BASE_URL to the bot API environment.' });
  const now = Date.now(); const rate = assistantRateLimits.get(req.user.id) || { count: 0, resetAt: now + 60_000 };
  if (rate.resetAt <= now) { rate.count = 0; rate.resetAt = now + 60_000; }
  if (rate.count >= 10) return res.status(429).json({ error: 'AI assistant limit reached. Try again in one minute.' });
  rate.count += 1; assistantRateLimits.set(req.user.id, rate);
  if (assistantRateLimits.size > 5000) for (const [id, value] of assistantRateLimits) if (value.resetAt <= now) assistantRateLimits.delete(id);
  try {
    const result = await requestAIResponse({
      instructions: 'You are the THANXIEE Dashboard assistant. Answer questions about WANNA-CRY THANXIEE, its pairing, multi-user WhatsApp sessions, public commands, security, and dashboard features. Be honest about features that are not configured or implemented. Never claim to control a WhatsApp account without verified authorization.',
      input: question, maxOutputTokens: 900, signal: AbortSignal.timeout(30_000)
    });
    res.json({ answer: result.text || 'I could not prepare an answer.' });
  } catch (error) { logger.error({ err: error }, 'Chat assistant request failed'); res.status(503).json({ error: 'The AI assistant is temporarily unavailable.' }); }
});


app.get('/api/account/sessions', requireAuth, async (req, res) => {
  try { res.json({ sessions: await listSessionsForOwner(req.user.id) }); }
  catch (error) { logger.error({ err: error }, 'Account session list failed'); res.status(503).json({ error: 'Your WhatsApp sessions are temporarily unavailable.' }); }
});
app.post('/api/account/sessions/claim', requireAuth, async (req, res) => {
  try {
    const sessionId = String(req.body?.sessionId || ''), claimToken = String(req.body?.claimToken || '');
    if (!/^wa_[a-f0-9]{40}$/.test(sessionId) || claimToken.length < 32 || claimToken.length > 200) return res.status(400).json({ error: 'Invalid session claim details.' });
    const hash = require('node:crypto').createHash('sha256').update(claimToken).digest('hex');
    const claimed = await claimSession(sessionId, hash, req.user.id);
    if (!claimed) return res.status(409).json({ error: 'This session claim is invalid, expired, or already linked to an account.' });
    res.status(200).json({ session: claimed });
  } catch (error) { logger.error({ err: error }, 'Session claim failed'); res.status(503).json({ error: 'Could not link this WhatsApp session to your account.' }); }
});
app.post('/api/account/sessions/resume', requireAuth, async (req, res) => {
  try {
    const sessionId = String(req.body?.sessionId || '');
    if (!/^wa_[a-f0-9]{40}$/.test(sessionId)) return res.status(400).json({ error: 'Invalid session identifier.' });
    const owned = await listSessionsForOwner(req.user.id);
    if (!owned.some(item => item.session_id === sessionId)) return res.status(404).json({ error: 'Session not found in your account.' });
    await resumeSession(sessionId);
    res.json({ success: true });
  } catch (error) { logger.error({ err: error }, 'Account session resume failed'); res.status(409).json({ error: error.message || 'Could not resume this session.' }); }
});

app.post('/api/account/sessions/disconnect', requireAuth, async (req, res) => {
  try {
    const sessionId = String(req.body?.sessionId || '');
    if (!/^wa_[a-f0-9]{40}$/.test(sessionId)) return res.status(400).json({ error: 'Invalid session identifier.' });
    const owned = await listSessionsForOwner(req.user.id);
    if (!owned.some(item => item.session_id === sessionId)) return res.status(404).json({ error: 'Session not found in your account.' });
    const result = await stopSession(sessionId, false);
    if (!result.success) return res.status(409).json({ error: 'This session is not controlled by the current bot host.' });
    res.json({ success: true });
  } catch (error) { logger.error({ err: error }, 'Account session disconnect failed'); res.status(503).json({ error: 'Could not disconnect this session.' }); }
});

app.get('/api/dashboard/sessions', requireAuth, requireOwner, async (_req, res) => {
  try { const sessions = await listSessions(); const online = sessions.filter(item => item.status === 'online').length; res.json({ sessions, summary: { total: sessions.length, online, offline: sessions.length - online } }); }
  catch (error) { logger.error({ err: error }, 'Session list failed'); res.status(503).json({ error: 'WhatsApp session data temporarily unavailable.' }); }
});
app.get('/api/dashboard/sessions/history', requireAuth, requireOwner, async (req, res) => {
  try { res.json({ events: await listSessionEvents(req.query.limit || 100) }); }
  catch (error) { logger.error({ err: error }, 'Session history failed'); res.status(503).json({ error: 'Session history temporarily unavailable.' }); }
});
app.post('/api/dashboard/sessions/resume', requireAuth, requireOwner, async (req, res) => {
  try {
    const sessionId = String(req.body?.sessionId || '');
    if (!/^wa_[a-f0-9]{40}$/.test(sessionId)) return res.status(400).json({ error: 'Invalid session identifier.' });
    await resumeSession(sessionId);
    res.json({ success: true });
  } catch (error) { res.status(409).json({ error: error.message || 'Could not resume session.' }); }
});
app.post('/api/dashboard/sessions/disconnect', requireAuth, requireOwner, async (req, res) => {
  try {
    const sessionId = String(req.body?.sessionId || '');
    if (!/^wa_[a-f0-9]{40}$/.test(sessionId)) return res.status(400).json({ error: 'Invalid session identifier.' });
    const result = await stopSession(sessionId, false);
    if (!result.success) return res.status(409).json({ error: 'This session is not controlled by this Render instance. It was not disconnected.' });
    res.json({ success: true });
  } catch (error) { logger.error({ err: error }, 'Session disconnect failed'); res.status(503).json({ error: 'Could not disconnect session.' }); }
});
app.get('/api/dashboard/summary', requireAuth, requireOwner, async (_req, res) => {
  try { const sessions = await listSessions(); const online = sessions.filter(item => item.status === 'online').length; res.json({ service: { total: sessions.length, online, offline: sessions.length - online }, vip: await vipStore.dashboardSummary(), checkedAt: new Date().toISOString() }); }
  catch (error) { logger.error({ err: error }, 'Dashboard summary failed'); res.status(503).json({ error: 'Dashboard data temporarily unavailable.' }); }
});
app.get('/api/dashboard/vip-members', requireAuth, requireOwner, async (req, res) => {
  try { res.json({ members: await vipStore.listMembers({ limit: req.query.limit || 200, search: req.query.search || '' }) }); }
  catch (error) { logger.error({ err: error }, 'Dashboard member list failed'); res.status(503).json({ error: 'VIP member data temporarily unavailable.' }); }
});
app.post('/api/dashboard/vip-members/create', requireAuth, requireOwner, vipMutationRateLimit, async (req, res) => {
  try {
    const number = String(req.body?.number || '').replace(/\D/g, '');
    const codeMinutes = Number(req.body?.codeMinutes || 10);
    const sessionMinutes = Number(req.body?.sessionMinutes || 1440);
    if (number.length < 8 || number.length > 15 || !Number.isInteger(codeMinutes) || codeMinutes < 1 || codeMinutes > 1440 || !Number.isInteger(sessionMinutes) || sessionMinutes < 1 || sessionMinutes > 525600) {
      return res.status(400).json({ error: 'Enter a valid WhatsApp number, code expiry (1–1440 minutes), and VIP duration (1–525600 minutes).' });
    }
    const result = await vipStore.createPasscode(`${number}@s.whatsapp.net`, codeMinutes, sessionMinutes, process.env.OWNER_NUMBER || 'dashboard-owner');
    const workspace = await getOwnerWorkspace(req.user.id);
    await recordWorkspaceActivity(req, workspace.id, 'vip.passcode_created', 'vip', number, { codeExpiresAt: result.expiresAt, sessionMinutes });
    res.status(201).json({ number, code: result.code, codeExpiresAt: result.expiresAt, sessionMinutes });
  } catch (error) { logger.error({ err: error }, 'Dashboard VIP passcode creation failed'); res.status(503).json({ error: 'Could not create VIP passcode.' }); }
});
app.post('/api/dashboard/vip-members/revoke', requireAuth, requireOwner, vipMutationRateLimit, async (req, res) => {
  try {
    const number = String(req.body?.number || '').replace(/\D/g, '');
    if (number.length < 8 || number.length > 15) return res.status(400).json({ error: 'Enter a valid WhatsApp number.' });
    await vipStore.revoke(`${number}@s.whatsapp.net`);
    const workspace = await getOwnerWorkspace(req.user.id);
    await recordWorkspaceActivity(req, workspace.id, 'vip.access_revoked', 'vip', number);
    res.json({ success: true, number });
  } catch (error) { logger.error({ err: error }, 'Dashboard VIP revoke failed'); res.status(503).json({ error: 'Could not revoke VIP access.' }); }
});

async function getOwnerWorkspace(userId) {
  const { data: owned, error: ownedError } = await db.from('workspaces').select('id,name,slug,created_by').eq('created_by', userId).order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (ownedError) throw ownedError;
  if (owned) {
    const { data: existingMembership, error: existingMembershipError } = await db.from('workspace_members')
      .select('id,role').eq('workspace_id', owned.id).eq('user_id', userId).maybeSingle();
    if (existingMembershipError) throw existingMembershipError;
    if (!existingMembership) {
      const { error: ownerInsertError } = await db.from('workspace_members').insert({ workspace_id: owned.id, user_id: userId, role: 'owner' });
      if (ownerInsertError && !String(ownerInsertError.message || '').toLowerCase().includes('duplicate')) throw ownerInsertError;
    } else if (existingMembership.role !== 'owner') {
      const { error: ownerRoleError } = await db.from('workspace_members').update({ role: 'owner' }).eq('id', existingMembership.id);
      if (ownerRoleError) throw ownerRoleError;
    }
    return owned;
  }
  const { data: membership, error: membershipError } = await db.from('workspace_members').select('workspace_id,role').eq('user_id', userId).order('joined_at', { ascending: true }).limit(1).maybeSingle();
  if (membershipError) throw membershipError;
  if (membership?.workspace_id) {
    const { data, error } = await db.from('workspaces').select('id,name,slug,created_by').eq('id', membership.workspace_id).maybeSingle();
    if (error) throw error;
    if (data) return data;
  }
  const slug = `thanxiee-${String(userId).replace(/-/g, '').slice(0, 12)}`;
  const { data: created, error: createError } = await db.from('workspaces').insert({ name: 'THANXIEE DEV', slug, created_by: userId, plan: 'free', status: 'active' }).select('id,name,slug,created_by').single();
  if (createError) throw createError;
  const { error: memberCreateError } = await db.from('workspace_members').insert({ workspace_id: created.id, user_id: userId, role: 'owner' });
  if (memberCreateError && !String(memberCreateError.message || '').toLowerCase().includes('duplicate')) throw memberCreateError;
  return created;
}
async function recordWorkspaceActivity(req, workspaceId, action, targetType, targetId, details = {}) {
  try {
    const { error } = await db.from('workspace_activity_logs').insert({
      workspace_id: workspaceId, actor_user_id: req.user.id, action, target_type: targetType,
      target_id: targetId ? String(targetId) : null, details
    });
    if (error) throw error;
  } catch (error) {
    logger.warn({ err: error, action }, 'Workspace activity log write failed');
  }
}
app.get('/api/dashboard/members', requireAuth, requireOwner, async (req, res) => {
  try {
    const workspace = await getOwnerWorkspace(req.user.id);
    const { data: memberships, error } = await db.from('workspace_members')
      .select('id,workspace_id,user_id,role,joined_at').eq('workspace_id', workspace.id)
      .order('joined_at', { ascending: true }).limit(250);
    if (error) throw error;
    const ids = (memberships || []).map(row => row.user_id);
    const { data: profiles, error: profileError } = ids.length
      ? await db.from('chat_profiles').select('user_id,display_name,username').in('user_id', ids)
      : { data: [], error: null };
    if (profileError) throw profileError;
    const profileMap = new Map((profiles || []).map(row => [row.user_id, row]));
    const members = await Promise.all((memberships || []).map(async row => {
      const { data: authData } = await authVerifier.auth.admin.getUserById(row.user_id);
      const profile = profileMap.get(row.user_id) || {};
      return { ...row, email: authData?.user?.email || '', display_name: profile.display_name || authData?.user?.user_metadata?.display_name || 'THANXIEE member', username: profile.username || '' };
    }));
    res.json({ workspace, members });
  } catch (error) {
    logger.error({ err: error }, 'Workspace member list failed');
    res.status(503).json({ error: 'Member data is temporarily unavailable. Check the workspace tables and policies.' });
  }
});
app.post('/api/dashboard/members/invite', requireAuth, requireOwner, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = String(req.body?.role || 'member');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['admin', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Enter a valid email address and choose admin or member.' });
    }
    const workspace = await getOwnerWorkspace(req.user.id);
    const { data: inviteData, error: inviteError } = await authVerifier.auth.admin.inviteUserByEmail(email, {
      data: { invited_to_workspace: workspace.id, invited_by: req.user.id }
    });
    if (inviteError) throw inviteError;
    const invitedUser = inviteData?.user;
    if (!invitedUser?.id) throw new Error('The invitation was sent but no user record was returned.');
    const { error: insertError } = await db.from('workspace_members').insert({
      workspace_id: workspace.id, user_id: invitedUser.id, role
    });
    if (insertError) throw insertError;
    await recordWorkspaceActivity(req, workspace.id, 'member.invited', 'member', invitedUser.id, { email, role });
    res.status(201).json({ success: true, member: { user_id: invitedUser.id, email, role } });
  } catch (error) {
    logger.warn({ err: error }, 'Workspace member invitation failed');
    res.status(409).json({ error: error.message || 'Could not invite this member.' });
  }
});
app.patch('/api/dashboard/members/:memberId/role', requireAuth, requireOwner, async (req, res) => {
  try {
    const memberId = String(req.params.memberId || '');
    const role = String(req.body?.role || '');
    if (!/^[0-9a-f-]{36}$/i.test(memberId) || !['admin', 'member'].includes(role)) return res.status(400).json({ error: 'Choose a valid member and role.' });
    const workspace = await getOwnerWorkspace(req.user.id);
    const { data, error } = await db.from('workspace_members').update({ role })
      .eq('id', memberId).eq('workspace_id', workspace.id).neq('role', 'owner')
      .select('id,user_id,role').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Member not found or owner role cannot be changed.' });
    await recordWorkspaceActivity(req, workspace.id, 'member.role_changed', 'member', data.user_id, { role });
    res.json({ success: true, member: data });
  } catch (error) {
    logger.error({ err: error }, 'Workspace member role update failed');
    res.status(503).json({ error: 'Could not update this member role.' });
  }
});
app.delete('/api/dashboard/members/:memberId', requireAuth, requireOwner, async (req, res) => {
  try {
    const memberId = String(req.params.memberId || '');
    if (!/^[0-9a-f-]{36}$/i.test(memberId)) return res.status(400).json({ error: 'Invalid member identifier.' });
    const workspace = await getOwnerWorkspace(req.user.id);
    const { data, error } = await db.from('workspace_members').delete()
      .eq('id', memberId).eq('workspace_id', workspace.id).neq('role', 'owner')
      .select('id,user_id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Member not found or owner membership cannot be removed.' });
    await recordWorkspaceActivity(req, workspace.id, 'member.removed', 'member', data.user_id);
    res.json({ success: true });
  } catch (error) {
    logger.error({ err: error }, 'Workspace member removal failed');
    res.status(503).json({ error: 'Could not remove this member.' });
  }
});
app.get('/api/dashboard/activity', requireAuth, requireOwner, async (req, res) => {
  try {
    const workspace = await getOwnerWorkspace(req.user.id);
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 250);
    const { data, error } = await db.from('workspace_activity_logs')
      .select('id,actor_user_id,action,target_type,target_id,details,created_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    res.json({ events: data || [] });
  } catch (error) {
    logger.error({ err: error }, 'Workspace activity list failed');
    res.status(503).json({ error: 'Activity logs are unavailable. Apply the dashboard activity migration first.' });
  }
});
app.get('/api/dashboard/integrations', requireAuth, requireOwner, async (_req, res) => {
  res.json({
    supabase: { configured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) },
    bot: { configured: true, enabled: process.env.BOT_ENABLED === 'true', serverId: serverRegistry.serverId, region: serverRegistry.region },
    ai: { configured: isAIConfigured(), provider: process.env.AI_PROVIDER || (process.env.GEMINI_API_KEY ? 'gemini' : 'not configured') },
    media: { configured: Boolean(process.env.MEDIA_PROVIDER_URL || process.env.MEDIA_EXTENDED_PROVIDER_URL) },
    checkedAt: new Date().toISOString()
  });
});

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, '0.0.0.0', () => logger.info({ port, serverId:serverRegistry.serverId, region:serverRegistry.region }, 'WANNA CRY HTTP service ready'));
serverRegistry.start(sessionSummary);
let expiryTimer = null;
let recoveryTimer = null;
async function sendVipExpiryNotifications() {
  const notices = await vipStore.claimExpiryNotifications();
  for (const notice of notices) {
    const expires = new Date(notice.expires_at).toLocaleString('en-GB', { timeZone: 'Africa/Harare' });
    const message = notice.notice_type === 'three_days'
      ? `🔔 WANNA-CRY VIP REMINDER\nYour VIP access will expire within 3 days.\nExpiry: ${expires} (Harare).\nContact the bot owner to renew your access.`
      : `⏰ WANNA-CRY VIP EXPIRED\nYour VIP access has expired.\nExpiry: ${expires} (Harare).\nContact the bot owner if you wish to renew.`;
    try {
      const delivered = await sendMessageToNumber(notice.jid, { text: message });
      if (delivered) await vipStore.completeExpiryNotification(notice);
      else await vipStore.releaseExpiryNotification(notice);
    } catch (error) {
      await vipStore.releaseExpiryNotification(notice).catch(releaseError => logger.error({ err: releaseError }, 'VIP notice claim release failed'));
      logger.error({ err: error, jid: notice.jid }, 'VIP expiry notification failed');
    }
  }
}
if (process.env.BOT_ENABLED === 'true') restoreSessions().then(() => {
  recoveryTimer = setInterval(() => recoverOrphanedSessions().catch(err => logger.warn({err},'Session failover recovery sweep failed')), 60_000);
  recoveryTimer.unref?.();
  sendVipExpiryNotifications().catch(err => logger.error({ err }, 'VIP expiry sweep failed'));
  expiryTimer = setInterval(() => sendVipExpiryNotifications().catch(err => logger.error({ err }, 'VIP expiry sweep failed')), 15 * 60 * 1000);
  expiryTimer.unref?.();
}).catch(err => { logger.fatal({ err }, 'Saved WhatsApp sessions could not be restored'); process.exitCode = 1; });
else logger.warn('BOT_ENABLED=false: health service only; WhatsApp sessions are not started.');
let shutdownStarted = false;
async function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  logger.info({ signal }, 'Shutting down');
  if (expiryTimer) clearInterval(expiryTimer);
  if (recoveryTimer) clearInterval(recoveryTimer);
  await serverRegistry.stop().catch(error => logger.warn({err:error},'Server registry shutdown failed'));
  const forceExit = setTimeout(() => process.exit(1), 15_000);
  forceExit.unref?.();
  try { await stopAllSessions(); }
  catch (error) { logger.error({ err: error }, 'Session shutdown failed'); }
  server.close(() => { clearTimeout(forceExit); process.exit(0); });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
