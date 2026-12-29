'use strict';

const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function createReminderStore(sessionId) {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return {
    async create({ targetJid, text, dueAt, createdBy }) {
      const { data, error } = await db.from('bot_reminders').insert({ session_id: sessionId, target_jid: targetJid, reminder_text: text, due_at: dueAt, created_by: createdBy, status: 'pending' }).select('id,target_jid,reminder_text,due_at,status').single();
      if (error) throw new Error(`Could not save reminder: ${error.message}`);
      return data;
    },
    async list(limit = 20) {
      const { data, error } = await db.from('bot_reminders').select('id,target_jid,reminder_text,due_at,status,created_at').eq('session_id', sessionId).in('status', ['pending','sending']).order('due_at', { ascending: true }).limit(Math.min(Math.max(Number(limit) || 20, 1), 50));
      if (error) throw new Error(`Could not list reminders: ${error.message}`);
      return data || [];
    },
    async cancel(id) {
      const { data, error } = await db.from('bot_reminders').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('session_id', sessionId).eq('id', id).eq('status', 'pending').select('id').maybeSingle();
      if (error) throw new Error(`Could not cancel reminder: ${error.message}`);
      return Boolean(data);
    },
    async claimDue(limit = 10) {
      const { data, error } = await db.rpc('claim_wanna_cry_due_reminders', { p_session_id: sessionId, p_limit: limit });
      if (error) throw new Error(`Could not claim due reminders: ${error.message}`);
      return data || [];
    },
    async markSent(id) {
      const { error } = await db.from('bot_reminders').update({ status: 'sent', sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('session_id', sessionId).eq('id', id).eq('status', 'sending');
      if (error) throw new Error(`Could not mark reminder sent: ${error.message}`);
    },
    async markFailed(id, message) {
      const { data, error } = await db.from('bot_reminders').select('attempts').eq('session_id', sessionId).eq('id', id).maybeSingle();
      if (error) throw new Error(`Could not read reminder retry count: ${error.message}`);
      const attempts = Number(data?.attempts || 0) + 1;
      const patch = { attempts, status: attempts >= 3 ? 'failed' : 'pending', last_error: String(message || '').slice(0, 500), updated_at: new Date().toISOString() };
      if (attempts < 3) patch.due_at = new Date(Date.now() + 60_000).toISOString();
      const { error: updateError } = await db.from('bot_reminders').update(patch).eq('session_id', sessionId).eq('id', id).eq('status', 'sending');
      if (updateError) throw new Error(`Could not update reminder retry state: ${updateError.message}`);
    }
  };
}
module.exports = { createReminderStore };
