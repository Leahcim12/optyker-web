// Cloud Relay edge function with a fake database: empty queue, real command, guardian diagnosis.
// No Supabase project, no network: the module is loaded with its imports replaced by fakes.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';

const here=dirname(fileURLToPath(import.meta.url));
const source=readFileSync(join(here,'../supabase/functions/optyker-rch-relay-api/index.ts'),'utf8');
const code=stripTypeScriptTypes(source
  .replace('import "jsr:@supabase/functions-js/edge-runtime.d.ts";','')
  .replace('import { createClient } from "jsr:@supabase/supabase-js@2";','const {createClient}=globalThis.__fakeSupabase;'));

const secret='b'.repeat(64),machineId='4b865a4d-e3ab-4159-a3db-09a5da5543e2';
const connector={id:'ddb15233-0da0-489d-893a-f64bafdb7a8d',machine_id:machineId,serial:'72IV6003831',active:true,secret_hash:createHash('sha256').update(secret).digest('hex')};
const state={rpc:null,updates:[]};
function query(table){
  let op='select',payload=null;
  const q={
    select(){return q},eq(){return q},order(){return q},limit(){return q},
    update(p){op='update';payload=p;return q},insert(p){op='insert';payload=p;return q},upsert(p){op='upsert';payload=p;return q},
    async maybeSingle(){return result()},async single(){return result()},
    then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)}
  };
  function result(){
    if(op==='update'){state.updates.push({table,payload});return {data:null,error:null}}
    if(table==='optyker_rch_connectors')return {data:connector,error:null};
    return {data:null,error:null};
  }
  return q;
}
globalThis.__fakeSupabase={createClient:()=>({from:query,rpc:async()=>({data:state.rpc,error:null})})};
globalThis.Deno={env:{get:()=>''},serve:handler=>{globalThis.__relayHandler=handler}};
const dir=mkdtempSync(join(tmpdir(),'relay-api-'));
try{
  writeFileSync(join(dir,'relay.mjs'),code);
  await import(pathToFileURL(join(dir,'relay.mjs')).href);
}finally{rmSync(dir,{recursive:true,force:true})}
const handler=globalThis.__relayHandler;
assert.equal(typeof handler,'function','Deno.serve handler registered');

async function call(action,payload){
  const res=await handler(new Request('https://relay.test/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,payload})}));
  return {status:res.status,body:await res.json()};
}
const poll=status=>call('poll',{machine_id:machineId,secret,connector_version:'2.2-daily-closure',status});

// Empty queue: PostgREST turns the NULL composite into an object whose fields are all null.
state.rpc={id:null,kind:null,fiscal_job_id:null,claim_token:null,expires_at:null,serial:null,state:null};
let r=await poll({ok:true,mode:'REG'});
assert.equal(r.status,200);
assert.deepEqual(r.body,{ok:true,data:{command:null}},'all-null record is an empty queue');
state.rpc=null;
r=await poll({ok:true,mode:'REG'});
assert.deepEqual(r.body,{ok:true,data:{command:null}},'null is an empty queue');

// A real queued command still reaches the PC cassa.
state.rpc={id:'3f2b6c1e-8a4d-4c2b-9e1f-0a1b2c3d4e5f',kind:'drawer',fiscal_job_id:null,claim_token:'',expires_at:'2026-12-18T10:00:00Z'};
r=await poll({ok:true,mode:'REG'});
assert.equal(r.body.data.command.id,'3f2b6c1e-8a4d-4c2b-9e1f-0a1b2c3d4e5f');
assert.equal(r.body.data.command.kind,'drawer');

// Guardian diagnosis kept (bounded), unknown fields dropped.
state.updates.length=0;state.rpc=null;
await poll({ok:false,mode:'',idleState:'',errorCode:0,printerError:0,paperEnd:0,coverOpen:0,busy:0,lastCmd:0,error:'timeout',rchResponse:false,
  diag:'rch_stuck',diagText:'La RCH è in rete ma non risponde ai comandi: spegnila e riaccendila (solo la RCH, non i computer).'+'x'.repeat(400),
  diagSince:'2026-12-18T08:20:00.000Z',diagLast:'18/12 09:21-09:34 (13 min): RCH non raggiungibile in rete',guardianVersion:'1.0-guardiano',guardianAlive:true,
  workerRevision:'2.4-guardian',autoReg:true,secret:'never stored',raw:'<xml/>'});
const saved=state.updates.find(u=>u.table==='optyker_rch_connectors').payload.last_status;
assert.equal(saved.diag,'rch_stuck');
assert.ok(saved.diagText.startsWith('La RCH è in rete') && saved.diagText.length===240,'diagnosis text bounded to 240 characters');
assert.equal(saved.diagSince,'2026-12-18T08:20:00.000Z');
assert.match(saved.diagLast,/RCH non raggiungibile/);
assert.equal(saved.guardianVersion,'1.0-guardiano');
assert.equal(saved.guardianAlive,true);
assert.equal(saved.rchResponse,false);
assert.equal(saved.workerRevision,'2.4-guardian');
assert.ok(!('secret' in saved) && !('raw' in saved),'only known fields are stored');

// An older Cloud Relay (2.3) without the new fields still works.
state.updates.length=0;
await poll({ok:true,mode:'REG',idleState:'0',errorCode:0,printerError:0,paperEnd:0,coverOpen:0,busy:0,lastCmd:1,error:'',workerRevision:'2.3-reg-auto',autoReg:true});
const old=state.updates.find(u=>u.table==='optyker_rch_connectors').payload.last_status;
assert.equal(old.ok,true);assert.equal(old.diag,'');assert.equal(old.guardianAlive,false);

// Wrong machine secret is still refused.
r=await call('poll',{machine_id:machineId,secret:'c'.repeat(64),status:{}});
assert.equal(r.status,401);
console.log('PASS relay API: empty queue, real command, guardian diagnosis, older Cloud Relay, machine auth.');
