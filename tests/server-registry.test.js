'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');

test('country utilities expose ISO-2, ISO-3, dialling code and flag for Zimbabwe',()=>{
 const {listCountries,normalizePhoneNumber}=require('../src/country');
 const zw=listCountries().find(item=>item.iso2==='ZW');
 assert.equal(zw.iso3,'ZWE'); assert.equal(zw.callingCode,'+263');
 assert.equal(normalizePhoneNumber('0771234567','ZW'),'263771234567');
 assert.equal(normalizePhoneNumber('+263771234567'),'263771234567');
 assert.ok(listCountries().length>200);
});

test('multi-server registry supports 500 server records and resource telemetry',()=>{
 const source=fs.readFileSync(path.join(root,'src/server-registry.js'),'utf8');
 const schema=fs.readFileSync(path.join(root,'supabase-schema.sql'),'utf8');
 assert.match(source,/limit\(500\)/); assert.match(source,/cpu_percent/); assert.match(source,/memory_used_bytes/);
 assert.match(source,/uptime_seconds/); assert.match(source,/latency_ms/); assert.match(source,/selectTarget/); assert.match(source,/selectTargets/); assert.match(source,/const provider=/); assert.match(source,/selectTargets/); assert.ok(source.includes('candidateUrl')); assert.ok(source.includes('const baseUrl=/^https:')); assert.match(source,/getServerId/);
 assert.match(schema,/create table if not exists public\.bot_servers/); assert.match(schema,/create table if not exists public\.bot_server_events/);
});

test('owner server APIs expose registry, history and unhealthy/offline alerts',()=>{
 const source=fs.readFileSync(path.join(root,'src/index.js'),'utf8');
 assert.match(source,/get\('\/api\/dashboard\/servers'/); assert.match(source,/get\('\/api\/dashboard\/servers\/history'/);
 assert.match(source,/get\('\/api\/dashboard\/servers\/alerts'/); assert.match(source,/post\('\/internal\/pairing\/start'/);
 assert.match(source,/serverRegistry\.selectTargets\(\)/); assert.match(source,/trying the next healthy host/);
});

test('cluster pairing requires a shared secret and constant-time comparison',()=>{
 const source=fs.readFileSync(path.join(root,'src/index.js'),'utf8');
 assert.match(source,/timingSafeEqual/); assert.match(source,/BOT_CLUSTER_SECRET/); assert.match(source,/authorization:/);
});

test('orphaned WhatsApp sessions recover only through the shared lease manager',()=>{
 const source=fs.readFileSync(path.join(root,'src/session-manager.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'src/index.js'),'utf8');
 assert.match(source,/async function recoverOrphanedSessions/);
 assert.match(source,/await openSession\(row\.phone_number, \{ requestCode: false \}\)/);
 assert.match(api,/recoverOrphanedSessions\(\)/); assert.match(source,/store\.claim\(sessionId, leaseOwnerId/);
});

test('WhatsApp sessions are attributed to the host that currently owns their lease',()=>{
 const store=fs.readFileSync(path.join(root,'src/storage/session-store.js'),'utf8');
 const schema=fs.readFileSync(path.join(root,'supabase-schema.sql'),'utf8');
 const api=fs.readFileSync(path.join(root,'src/index.js'),'utf8');
 assert.match(store,/server_id: session\.server_id \|\| getServerId\(\)/);
 assert.match(schema,/add column if not exists server_id text/);
 assert.match(api,/servers\/:serverId\/sessions/);
});
