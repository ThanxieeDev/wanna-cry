'use strict';

const { createClient } = require('@supabase/supabase-js');
function required(name) { const value = process.env[name]; if (!value) throw new Error(`Missing required environment variable: ${name}`); return value; }
function createContactStore(sessionId) {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    async list(limit = 5000) {
      const { data, error } = await db.from('bot_contacts').select('jid,phone_number,lid,full_name,notify,updated_at').eq('session_id', sessionId).order('full_name', { ascending: true }).limit(Math.min(Math.max(Number(limit) || 100, 1), 5000));
      if (error) throw new Error(`Could not list contacts: ${error.message}`);
      return data || [];
    },
    async upsert(contacts) {
      const rows = (contacts || []).map(c => ({
        session_id: sessionId,
        jid: String(c.id || c.jid || c.phoneNumber || '').trim(),
        phone_number: c.phoneNumber ? String(c.phoneNumber) : (String(c.id || '').endsWith('@s.whatsapp.net') ? String(c.id).split('@')[0] : null),
        lid: c.lid ? String(c.lid) : (String(c.id || '').endsWith('@lid') ? String(c.id) : null),
        full_name: String(c.fullName || c.name || c.notify || c.pushName || '').slice(0, 200) || null,
        notify: String(c.notify || '').slice(0, 200) || null,
        updated_at: new Date().toISOString()
      })).filter(row => row.jid && row.jid.length <= 180);
      if (!rows.length) return 0;
      const { error } = await db.from('bot_contacts').upsert(rows, { onConflict: 'session_id,jid' });
      if (error) throw new Error(`Could not save contacts: ${error.message}`);
      return rows.length;
    },
    async remove(jid) {
      const { error } = await db.from('bot_contacts').delete().eq('session_id', sessionId).eq('jid', jid);
      if (error) throw new Error(`Could not remove contact: ${error.message}`);
    },
    async clear() {
      const { error } = await db.from('bot_contacts').delete().eq('session_id', sessionId);
      if (error) throw new Error(`Could not clear contacts: ${error.message}`);
    }
  };
}
module.exports = { createContactStore };
