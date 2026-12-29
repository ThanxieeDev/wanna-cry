'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function normalizeNumber(value) {
  return String(value || '').replace(/@s\.whatsapp\.net$/i, '').split(':')[0].replace(/\D/g, '');
}

function makeCode() {
  // 80 bits of randomness, using characters that are easy to distinguish.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(10);
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return output.match(/.{1,4}/g).join('-');
}

function codeHash(code) {
  const pepper = required('VIP_CODE_PEPPER');
  return crypto.createHmac('sha256', pepper).update(String(code).replace(/-/g, '').toUpperCase()).digest('hex');
}

function createVipStore() {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  return {
    async createPasscode(targetJid, codeTtlMinutes, sessionMinutes, createdBy) {
      const code = makeCode();
      const hash = codeHash(code);
      const expiresAt = new Date(Date.now() + codeTtlMinutes * 60_000).toISOString();
      const { error } = await db.from('vip_passcodes').insert({
        code_hash: hash,
        target_jid: targetJid,
        expires_at: expiresAt,
        session_minutes: sessionMinutes,
        created_by: createdBy
      });
      if (error) throw new Error(`Could not create VIP passcode: ${error.message}`);
      return { code, expiresAt };
    },

    async redeem(code, targetJid) {
      const { data, error } = await db.rpc('redeem_wanna_cry_vip_code', {
        p_code_hash: codeHash(code),
        p_target_jid: targetJid
      });
      if (error) throw new Error(`VIP redemption check failed: ${error.message}`);
      return Boolean(data);
    },

    async isVip(targetJid) {
      const { data, error } = await db.from('vip_sessions')
        .select('expires_at')
        .eq('jid', targetJid)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
      if (error) throw new Error(`VIP session check failed: ${error.message}`);
      return data || null;
    },

    async revoke(targetJid) {
      const now = new Date().toISOString();
      const { error: sessionError } = await db.from('vip_sessions').update({ expires_at: now }).eq('jid', targetJid);
      if (sessionError) throw new Error(`Could not revoke VIP session: ${sessionError.message}`);
      const { error: codeError } = await db.from('vip_passcodes').update({ revoked_at: now }).eq('target_jid', targetJid).is('revoked_at', null);
      if (codeError) throw new Error(`Could not revoke outstanding VIP passcodes: ${codeError.message}`);
      const { error: memberError } = await db.from('vip_members').update({ status: 'revoked', updated_at: now }).eq('jid', targetJid);
      if (memberError) throw new Error(`Could not update VIP register: ${memberError.message}`);
    },

    async revokePasscode(code) {
      const { error } = await db.from('vip_passcodes').update({ revoked_at: new Date().toISOString() }).eq('code_hash', codeHash(code)).is('revoked_at', null);
      if (error) throw new Error(`Could not revoke VIP passcode: ${error.message}`);
    },

    async lockAll() {
      const { error } = await db.from('vip_sessions').update({ expires_at: new Date().toISOString() }).gt('expires_at', new Date().toISOString());
      if (error) throw new Error(`Could not lock VIP sessions: ${error.message}`);
      const { error: memberError } = await db.from('vip_members').update({ status: 'revoked', updated_at: new Date().toISOString() }).eq('status', 'active');
      if (memberError) throw new Error(`Could not update VIP register: ${memberError.message}`);
    },

    async listMembers({ limit = 200, search = '' } = {}) {
      let query = db.from('vip_members').select('jid,display_name,status,joined_at,expires_at,last_notified_3d_at,expired_notified_at').order('expires_at', { ascending: true }).limit(Math.min(Math.max(Number(limit) || 200, 1), 500));
      if (search) query = query.ilike('jid', `%${String(search).replace(/[%_]/g, '')}%`);
      const { data, error } = await query;
      if (error) throw new Error(`Could not list VIP members: ${error.message}`);
      return data || [];
    },

    async dashboardSummary() {
      const now = new Date().toISOString();
      const [{ count: total, error: totalError }, { count: active, error: activeError }, { count: expired, error: expiredError }] = await Promise.all([
        db.from('vip_members').select('*', { count: 'exact', head: true }),
        db.from('vip_members').select('*', { count: 'exact', head: true }).eq('status', 'active').gt('expires_at', now),
        db.from('vip_members').select('*', { count: 'exact', head: true }).or(`status.eq.expired,expires_at.lte.${now}`)
      ]);
      if (totalError || activeError || expiredError) throw new Error(`Could not load VIP dashboard: ${(totalError || activeError || expiredError).message}`);
      return { total: total || 0, active: active || 0, expired: expired || 0 };
    },

    async claimExpiryNotifications() {
      const { data, error } = await db.rpc('claim_wanna_cry_vip_expiry_notifications');
      if (error) throw new Error(`Could not claim VIP expiry notifications: ${error.message}`);
      return data || [];
    },

    async completeExpiryNotification(notice) {
      const { error } = await db.rpc('complete_wanna_cry_vip_expiry_notification', {
        p_jid: notice.jid, p_notice_type: notice.notice_type
      });
      if (error) throw new Error(`Could not complete VIP notification: ${error.message}`);
    },

    async releaseExpiryNotification(notice) {
      const { error } = await db.rpc('release_wanna_cry_vip_expiry_notification', {
        p_jid: notice.jid, p_notice_type: notice.notice_type
      });
      if (error) throw new Error(`Could not release VIP notification claim: ${error.message}`);
    }
  };
}

module.exports = { createVipStore, normalizeNumber };
