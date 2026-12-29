'use strict';

const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function createGroupSettingsStore(sessionId) {
  if (!/^wa_[a-f0-9]{40}$/.test(String(sessionId || ''))) throw new Error('A valid WhatsApp session ID is required for group settings.');
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return {
    async getAll(groupJid) {
      const { data, error } = await db.from('bot_group_settings').select('setting_key,setting_value')
        .eq('session_id', sessionId).eq('group_jid', groupJid).limit(100);
      if (error) throw new Error(`Could not load group settings: ${error.message}`);
      return Object.fromEntries((data || []).map(row => [row.setting_key, row.setting_value]));
    },
    async get(groupJid, key) {
      const { data, error } = await db.from('bot_group_settings').select('setting_value')
        .eq('session_id', sessionId).eq('group_jid', groupJid).eq('setting_key', key).maybeSingle();
      if (error) throw new Error(`Could not load group setting: ${error.message}`);
      return data?.setting_value ?? null;
    },
    async set(groupJid, key, value) {
      const { error } = await db.from('bot_group_settings').upsert({
        session_id: sessionId, group_jid: groupJid, setting_key: key,
        setting_value: value, updated_at: new Date().toISOString()
      }, { onConflict: 'session_id,group_jid,setting_key' });
      if (error) throw new Error(`Could not save group setting: ${error.message}`);
    },
    async remove(groupJid, key) {
      const { error } = await db.from('bot_group_settings').delete()
        .eq('session_id', sessionId).eq('group_jid', groupJid).eq('setting_key', key);
      if (error) throw new Error(`Could not remove group setting: ${error.message}`);
    }
  };
}

module.exports = { createGroupSettingsStore };
