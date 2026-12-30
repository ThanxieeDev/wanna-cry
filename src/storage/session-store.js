'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { getServerId } = require('../server-registry');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function sessionIdForNumber(number) {
  return `wa_${crypto.createHash('sha256').update(String(number)).digest('hex').slice(0, 40)}`;
}
function createSessionStore() {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return {
    async claim(sessionId, instanceId, leaseSeconds = 90) {
      const { data, error } = await db.rpc('claim_wanna_cry_session_lease', {
        p_session_id: sessionId, p_instance_id: instanceId, p_lease_seconds: leaseSeconds
      });
      if (error) throw new Error(`Could not claim WhatsApp session lease: ${error.message}`);
      return Boolean(data);
    },
    async renew(sessionId, instanceId, leaseSeconds = 90) {
      const { data, error } = await db.rpc('renew_wanna_cry_session_lease', {
        p_session_id: sessionId, p_instance_id: instanceId, p_lease_seconds: leaseSeconds
      });
      if (error) throw new Error(`Could not renew WhatsApp session lease: ${error.message}`);
      return Boolean(data);
    },
    async release(sessionId, instanceId) {
      const { error } = await db.rpc('release_wanna_cry_session_lease', {
        p_session_id: sessionId, p_instance_id: instanceId
      });
      if (error) throw new Error(`Could not release WhatsApp session lease: ${error.message}`);
    },
    async upsert(session) {
      if (!session?.session_id || !session?.phone_number) throw new Error('A WhatsApp session ID and phone number are required.');
      // Update only supplied fields. A read/merge/upsert cycle can race with an
      // account claim and accidentally restore an old claim_token_hash or owner.
      const payload = { ...session, server_id: session.server_id || getServerId(), updated_at: new Date().toISOString() };
      const { data: existing, error: readError } = await db.from('bot_sessions')
        .select('session_id').eq('session_id', session.session_id).maybeSingle();
      if (readError) throw new Error(`Could not read WhatsApp session before update: ${readError.message}`);
      const result = existing
        ? await db.from('bot_sessions').update(payload).eq('session_id', session.session_id)
        : await db.from('bot_sessions').insert(payload);
      if (result.error) throw new Error(`Could not save WhatsApp session: ${result.error.message}`);
    },
    async list() {
      const { data, error } = await db.from('bot_sessions')
        .select('session_id,phone_number,status,server_id,created_at,connected_at,last_seen_at,disconnected_at')
        .neq('status', 'removed').order('created_at', { ascending: false }).limit(500);
      if (error) throw new Error(`Could not list WhatsApp sessions: ${error.message}`);
      return data || [];
    },
    async get(sessionId) {
      const { data, error } = await db.from('bot_sessions').select('*').eq('session_id', sessionId).maybeSingle();
      if (error) throw new Error(`Could not load WhatsApp session: ${error.message}`);
      return data || null;
    },
    async getSettings(sessionId) {
      const { data, error } = await db.from('bot_session_settings').select('setting_key,setting_value').eq('session_id', sessionId).limit(100);
      if (error) throw new Error(`Could not load bot settings: ${error.message}`);
      return Object.fromEntries((data || []).map(row => [row.setting_key, row.setting_value]));
    },
    async setSetting(sessionId, key, value) {
      const { error } = await db.from('bot_session_settings').upsert({ session_id: sessionId, setting_key: key, setting_value: value, updated_at: new Date().toISOString() }, { onConflict: 'session_id,setting_key' });
      if (error) throw new Error(`Could not save bot setting: ${error.message}`);
    },
    async setClaimToken(sessionId, tokenHash) {
      const { data, error } = await db.from('bot_sessions').update({ claim_token_hash: tokenHash, claim_token_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), updated_at: new Date().toISOString() }).eq('session_id', sessionId).is('owner_user_id', null).select('session_id').maybeSingle();
      if (error) throw new Error(`Could not prepare session claim: ${error.message}`);
      return Boolean(data);
    },
    async claimSession(sessionId, tokenHash, ownerUserId) {
      const { data, error } = await db.from('bot_sessions').update({ owner_user_id: ownerUserId, claim_token_hash: null, claim_token_expires_at: null, claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('session_id', sessionId).eq('claim_token_hash', tokenHash).gt('claim_token_expires_at', new Date().toISOString()).is('owner_user_id', null).select('session_id,phone_number,status,created_at,connected_at,last_seen_at').maybeSingle();
      if (error) throw new Error(`Could not claim WhatsApp session: ${error.message}`);
      return data || null;
    },
    async listForOwner(ownerUserId) {
      const { data, error } = await db.from('bot_sessions') .select('session_id,phone_number,status,server_id,created_at,connected_at,last_seen_at,disconnected_at').eq('owner_user_id', ownerUserId).neq('status', 'removed').order('created_at', { ascending: false }).limit(100);
      if (error) throw new Error(`Could not list your WhatsApp sessions: ${error.message}`);
      return data || [];
    },
    async listEvents({ limit = 100 } = {}) {
      const { data, error } = await db.from('bot_session_events').select('id,session_id,phone_number,previous_status,new_status,occurred_at').order('occurred_at', { ascending: false }).limit(Math.min(Math.max(Number(limit) || 100, 1), 500));
      if (error) throw new Error(`Could not list WhatsApp session history: ${error.message}`);
      return data || [];
    },
    async expirePairing(sessionId) {
      const { error } = await db.from('bot_sessions').update({ status: 'removed', owner_user_id: null, claim_token_hash: null, claim_token_expires_at: null, claimed_at: null, disconnected_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('session_id', sessionId).eq('status', 'pairing');
      if (error) throw new Error(`Could not expire abandoned pairing: ${error.message}`);
    },
    async remove(sessionId) {
      const { error } = await db.from('bot_sessions').update({ status: 'removed', owner_user_id: null, claim_token_hash: null, claim_token_expires_at: null, claimed_at: null, disconnected_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('session_id', sessionId);
      if (error) throw new Error(`Could not remove WhatsApp session: ${error.message}`);
    }
  };
}
module.exports = { createSessionStore, sessionIdForNumber };
