'use strict';
const os = require('node:os');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createClient } = require('@supabase/supabase-js');
function getServerId() {
  const baseUrl=String(process.env.BOT_SERVER_URL||process.env.RENDER_EXTERNAL_URL||'').replace(/\/$/,'');
  const identity=String(process.env.BOT_SERVER_ID||process.env.RENDER_SERVICE_ID||baseUrl||'local-thanxiee-server');
  return /^[a-zA-Z0-9_-]{3,100}$/.test(identity)?identity:'srv_'+crypto.createHash('sha256').update(identity).digest('hex').slice(0,24);
}
function createServerRegistry({ logger } = {}) {
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key)throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for server registry.');
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const candidateUrl=String(process.env.BOT_SERVER_URL||process.env.RENDER_EXTERNAL_URL||'').replace(/\/$/,'');
  const baseUrl=/^https:\/\//i.test(candidateUrl)?candidateUrl:'';
  const serverId=getServerId();
  const region=String(process.env.BOT_SERVER_REGION||process.env.RENDER_REGION||'unknown').slice(0,80);
  const name=String(process.env.BOT_SERVER_NAME||serverId).slice(0,120);
  const provider=String(process.env.BOT_SERVER_PROVIDER||(process.env.RENDER_SERVICE_ID?'render':process.env.RAILWAY_PROJECT_ID?'railway':process.env.KOYEB_APP?'koyeb':'custom')).slice(0,60);
  const capacity=Math.max(1,Math.min(Number(process.env.MAX_SESSIONS)||2,50));
  let timer=null,stopping=false,failures=0;
  async function heartbeat(summary={}) {
    const start=performance.now(),count=Number(summary.total)||0,online=Number(summary.online)||0;
    const cpus=os.cpus()||[],memoryTotal=os.totalmem(),memoryUsed=memoryTotal-os.freemem(),load=os.loadavg?.()[0]||0;
    const payload={server_id:serverId,name,region,base_url:baseUrl||null,status:count>=capacity?'busy':'online',session_count:count,online_sessions:online,session_capacity:capacity,
      cpu_percent:cpus.length?Math.min(100,Math.round(load/cpus.length*1000)/10):null,memory_total_bytes:memoryTotal,memory_used_bytes:memoryUsed,
      uptime_seconds:Math.floor(process.uptime()),last_seen_at:new Date().toISOString(),metadata:{provider,platform:process.platform,node:process.version,hostname:os.hostname().slice(0,120)}};
    const {error}=await db.from('bot_servers').upsert(payload,{onConflict:'server_id'});
    if(error)throw new Error('Server registry heartbeat failed: '+error.message);
    const latency=Math.round((performance.now()-start)*10)/10;
    await db.from('bot_servers').update({latency_ms:latency}).eq('server_id',serverId);
    failures=0;return {...payload,latency_ms:latency,available_sessions:Math.max(0,capacity-count)};
  }
  async function markFailure(error) {
    failures++;logger?.error?.({err:error,serverId,failures},'Server registry heartbeat failed');
    if(failures>=3)await db.from('bot_servers').update({status:'unhealthy',last_error:String(error?.message||error).slice(0,500)}).eq('server_id',serverId);
  }
  async function listServers() {
    const {data,error}=await db.from('bot_servers').select('*').order('created_at',{ascending:true}).limit(500);
    if(error)throw new Error('Could not list bot servers: '+error.message);
    const now=Date.now();
    const staleIds=(data||[]).filter(row=>!row.last_seen_at||now-new Date(row.last_seen_at).getTime()>90_000).map(row=>row.server_id);
    if(staleIds.length) await db.from('bot_servers').update({status:'offline'}).in('server_id',staleIds).neq('status','offline');
    return (data||[]).map(row=>{
      const age=row.last_seen_at?now-new Date(row.last_seen_at).getTime():Infinity,stale=age>90_000;
      return {...row,status:stale?'offline':row.status,heartbeat_age_seconds:Number.isFinite(age)?Math.max(0,Math.floor(age/1000)):null,
        available_sessions:Math.max(0,Number(row.session_capacity||0)-Number(row.session_count||0)),
        can_accept_sessions:!stale&&['online','busy'].includes(row.status)&&Number(row.session_count||0)<Number(row.session_capacity||0)&&Boolean(row.base_url)};
    });
  }
  async function selectTargets({ excludeIds = [] } = {}) {
    const excluded=new Set(excludeIds.map(value=>String(value)));
    const list=(await listServers()).filter(s=>s.can_accept_sessions&&!excluded.has(String(s.server_id)));
    const ratio=(used,total)=>used!==null&&used!==undefined&&used!==''&&Number.isFinite(Number(used))&&Number(total)>0?Math.max(0,Math.min(1,Number(used)/Number(total))):1;
    // Session load is the primary signal. CPU, memory pressure and observed
    // Supabase latency break ties so a nearly saturated host is not selected
    // merely because it has one fewer connected account.
    list.sort((a,b)=>{
      const score=s=>[
        ratio(s.session_count,s.session_capacity),
        ratio(s.cpu_percent,100),
        ratio(s.memory_used_bytes,s.memory_total_bytes),
        ratio(s.latency_ms,1000)
      ];
      const left=score(a),right=score(b);
      for(let i=0;i<left.length;i++)if(left[i]!==right[i])return left[i]-right[i];
      return Number(b.available_sessions)-Number(a.available_sessions);
    });
    return list;
  }
  async function selectTarget() {
    return (await selectTargets())[0]||null;
  }
  function start(getSummary) {
    if(timer)return;
    const run=async()=>{if(stopping)return;try{await heartbeat(getSummary());}catch(error){await markFailure(error);}};
    run().catch(()=>{});timer=setInterval(run,30_000);timer.unref?.();
  }
  async function stop() {
    stopping=true;if(timer)clearInterval(timer);timer=null;
    await db.from('bot_servers').update({status:'offline',last_seen_at:new Date().toISOString()}).eq('server_id',serverId);
  }
  return {serverId,region,name,capacity,baseUrl,heartbeat,listServers,selectTarget,start,stop};
}
module.exports={createServerRegistry,getServerId};
