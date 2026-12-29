'use strict';

const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('node:crypto');

function createStickerPackStore(sessionId, client = null) {
  if (!sessionId) throw new Error('A session ID is required for sticker collections.');
  const db = client || createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  async function checked(query) { const { data, error } = await query; if (error) throw error; return data; }
  async function get(nameOrId) {
    try { const byId=await checked(db.from('bot_sticker_packs').select('*').eq('session_id',sessionId).eq('pack_id',String(nameOrId)).maybeSingle()); if(byId)return byId; } catch {}
    return checked(db.from('bot_sticker_packs').select('*').eq('session_id',sessionId).eq('name',String(nameOrId)).maybeSingle());
  }
  return {
    async list(limit=30) { return checked(db.from('bot_sticker_packs').select('*').eq('session_id',sessionId).order('updated_at',{ascending:false}).limit(Math.max(1,Math.min(100,limit)))); },
    get,
    async create(name,author='THANXIEE DEV') {
      const clean=String(name||'').trim().slice(0,60); if(!clean) throw new Error('Pack name is required.');
      return checked(db.from('bot_sticker_packs').insert({session_id:sessionId,pack_id:randomUUID(),name:clean,author:String(author||'').slice(0,60)}).select('*').single());
    },
    async rename(nameOrId,newName) { const pack=await get(nameOrId); if(!pack) return null; const clean=String(newName||'').trim().slice(0,60); if(!clean) throw new Error('New pack name is required.'); return checked(db.from('bot_sticker_packs').update({name:clean,updated_at:new Date().toISOString()}).eq('session_id',sessionId).eq('pack_id',pack.pack_id).select('*').single()); },
    async remove(nameOrId) { const pack=await get(nameOrId); if(!pack) return null; const items=await checked(db.from('bot_sticker_items').select('*').eq('session_id',sessionId).eq('pack_id',pack.pack_id)); await checked(db.from('bot_sticker_packs').delete().eq('session_id',sessionId).eq('pack_id',pack.pack_id)); return {pack,items}; },
    async addItem(nameOrId,storagePath,emoji='🙂',sha256='') { const pack=await get(nameOrId); if(!pack) throw new Error('Sticker collection was not found.'); return checked(db.from('bot_sticker_items').insert({session_id:sessionId,item_id:randomUUID(),pack_id:pack.pack_id,storage_path:storagePath,emoji:String(emoji||'🙂').slice(0,24),sha256}).select('*').single()); },
    async items(nameOrId,limit=100) { const pack=await get(nameOrId); if(!pack) return null; const items=await checked(db.from('bot_sticker_items').select('*').eq('session_id',sessionId).eq('pack_id',pack.pack_id).order('created_at',{ascending:true}).limit(Math.max(1,Math.min(500,limit)))); return {pack,items}; },
    async removeItem(nameOrId,indexOrId) { const result=await this.items(nameOrId,500); if(!result) return null; const index=Number(indexOrId); const item=Number.isInteger(index)&&index>0?result.items[index-1]:result.items.find(row=>row.item_id===indexOrId); if(!item) return null; await checked(db.from('bot_sticker_items').delete().eq('session_id',sessionId).eq('item_id',item.item_id)); return {pack:result.pack,item}; },
    async search(query,limit=30) { const term=String(query||'').trim(); if(!term) return []; return checked(db.from('bot_sticker_packs').select('pack_id,name,author,updated_at').eq('session_id',sessionId).ilike('name',`%${term}%`).order('updated_at',{ascending:false}).limit(Math.max(1,Math.min(100,limit)))); }
  };
}

module.exports = { createStickerPackStore };
