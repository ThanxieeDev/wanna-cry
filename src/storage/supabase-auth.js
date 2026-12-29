'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function encryptionKey() {
  const key = Buffer.from(required('AUTH_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('AUTH_ENCRYPTION_KEY must decode from Base64 to exactly 32 bytes.');
  return key;
}
function encrypt(value, key, BufferJSON) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(value, BufferJSON.replacer));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), auth_tag: cipher.getAuthTag().toString('base64') };
}
function decrypt(row, key, BufferJSON) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(row.auth_tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(row.ciphertext, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'), BufferJSON.reviver);
}

async function createSupabaseAuthState(options = {}) {
  // Baileys 7 is ESM-only. Keep the rest of this project CommonJS and load it
  // lazily so health/command tests can run without opening a WhatsApp socket.
  const { initAuthCreds, BufferJSON, proto } = await import('@whiskeysockets/baileys');
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const table = process.env.SUPABASE_AUTH_TABLE || 'whatsapp_auth';
  const key = encryptionKey();
  const sessionId = String(options.sessionId || 'primary');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(sessionId)) throw new Error('Invalid WhatsApp session ID.');
  const scopedId = id => sessionId === 'primary' ? id : `${sessionId}:${id}`;
  const namespacePrefix = sessionId === 'primary' ? '' : `${sessionId}:`;

  async function getRows(ids) {
    if (!ids.length) return [];
    const { data, error } = await db.from(table).select('id,ciphertext,iv,auth_tag').in('id', ids);
    if (error) throw new Error(`Supabase read failed: ${error.message}`);
    return data || [];
  }
  async function put(id, value) {
    const { error } = await db.from(table).upsert({ id, ...encrypt(value, key, BufferJSON) }, { onConflict: 'id' });
    if (error) throw new Error(`Supabase write failed: ${error.message}`);
  }
  async function remove(ids) {
    if (!ids.length) return;
    const { error } = await db.from(table).delete().in('id', ids);
    if (error) throw new Error(`Supabase delete failed: ${error.message}`);
  }
  async function listIdsForType(type) {
    const prefix = scopedId(`${type}:`);
    const { data, error } = await db.from(table).select('id').gte('id', prefix).lt('id', `${prefix}\uffff`);
    if (error) throw new Error(`Supabase key listing failed: ${error.message}`);
    return (data || []).map(row => row.id).filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length));
  }
  async function removeNamespace() {
    if (!namespacePrefix) throw new Error('Refusing to clear the legacy primary auth namespace.');
    const { error } = await db.from(table).delete().gte('id', namespacePrefix).lt('id', `${namespacePrefix}\uffff`);
    if (error) throw new Error(`Supabase auth clear failed: ${error.message}`);
  }
  async function clearSignalKeys() {
    if (!namespacePrefix) throw new Error('Refusing to clear the legacy primary auth namespace.');
    const { error } = await db.from(table).delete().gte('id', namespacePrefix)
      .lt('id', `${namespacePrefix}\uffff`).neq('id', scopedId('__creds__'));
    if (error) throw new Error(`Supabase Signal-key clear failed: ${error.message}`);
  }

  const keys = {
    async get(type, ids) {
      const storageIds = ids.map(id => scopedId(`${type}:${id}`));
      const rows = await getRows(storageIds);
      const found = new Map(rows.map(row => [row.id, row]));
      const result = {};
      for (const id of ids) {
        const row = found.get(scopedId(`${type}:${id}`));
        if (!row) continue;
        let value = decrypt(row, key, BufferJSON);
        if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
        result[id] = value;
      }
      return result;
    },
    async set(data) {
      const deletes = [];
      for (const [type, entries] of Object.entries(data || {})) {
        for (const [id, value] of Object.entries(entries || {})) {
          if (value == null) deletes.push(scopedId(`${type}:${id}`));
        }
      }
      // One Postgres RPC commits the entire set operation atomically. Baileys
      // must not proceed while any Signal key write is still pending.
      const rows = [];
      for (const [type, entries] of Object.entries(data || {})) {
        for (const [id, value] of Object.entries(entries || {})) {
          if (value != null) rows.push({ id: scopedId(`${type}:${id}`), ...encrypt(value, key, BufferJSON) });
        }
      }
      const { error } = await db.rpc('write_wanna_cry_auth_rows', { p_rows: rows, p_delete_ids: deletes });
      if (error) throw new Error(`Supabase auth transaction failed: ${error.message}`);
    },
    async *listIds(type) {
      yield* await listIdsForType(type);
    },
    async *list(type) {
      const ids = await listIdsForType(type);
      const values = await keys.get(type, ids);
      for (const id of ids) if (Object.prototype.hasOwnProperty.call(values, id)) yield [id, values[id]];
    },
    async clear() {
      await clearSignalKeys();
    }
  };

  const state = { creds: null, keys };
  return {
    state,
    async init() {
      const rows = await getRows([scopedId('__creds__')]);
      state.creds = rows.length ? decrypt(rows[0], key, BufferJSON) : initAuthCreds();
      return state;
    },
    async saveCreds() {
      if (!state.creds) throw new Error('WhatsApp credentials not initialized.');
      await put(scopedId('__creds__'), state.creds);
    },
    async clear() {
      await removeNamespace();
      state.creds = initAuthCreds();
    },
    sessionId
  };
}
module.exports = { createSupabaseAuthState };
