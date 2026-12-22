import test,{beforeEach,afterEach} from "node:test";
import assert from "node:assert/strict";
import handler from "../api/v9-independent.js";

const originalFetch=globalThis.fetch;
const env=["DELTA_V9_STANDALONE_SB_URL","DELTA_V9_STANDALONE_SB_PUBLISHABLE_KEY"];
const before=Object.fromEntries(env.map(k=>[k,process.env[k]]));
function req(body){return {method:"POST",headers:{authorization:"Bearer "+"t".repeat(80)},body};}
function res(){return {headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(v){this.body=v;return this}};}
function response(body,status=200,headers={}){return {ok:status>=200&&status<300,status,json:async()=>body,headers:{get:k=>headers[k.toLowerCase()]||null}};}
function user(role){return {email:"user@delta.invalid",user_metadata:{nombre:"Usuario"},app_metadata:{v9_role:role,v9_active:true,v9_area:"AREA",v9_project:"TODOS"}};}
beforeEach(()=>{process.env.DELTA_V9_STANDALONE_SB_URL="https://biztlietuvvonigcfdwy.supabase.co";process.env.DELTA_V9_STANDALONE_SB_PUBLISHABLE_KEY="sb_publishable_"+"x".repeat(20);});
afterEach(()=>{globalThis.fetch=originalFetch;for(const k of env)before[k]===undefined?delete process.env[k]:process.env[k]=before[k];});

test("administrative V9 profiles only receive ROP02 and its read-only views",async()=>{
 globalThis.fetch=async(url)=>String(url).includes("/auth/v1/user")?response(user("ADMINISTRATIVO")):response([]);
 const r=res();await handler(req({action:"status"}),r);
 assert.equal(r.statusCode,200);assert.deepEqual(r.body.profile.allowedViews,["inicio","rop02_jm","rop02_fs","rop02_filosur","rop02_zorro","rop02_fierro","control"]);
 const denied=res();await handler(req({action:"rows",dataset:"rop05",limit:10,offset:0}),denied);assert.equal(denied.statusCode,403);
});
test("mechanic V9 profiles only receive scheduled maintenance",async()=>{
 globalThis.fetch=async(url)=>String(url).includes("/auth/v1/user")?response(user("MECANICO")):response([]);
 const r=res();await handler(req({action:"status"}),r);assert.equal(r.statusCode,200);assert.deepEqual(r.body.profile.allowedViews,["inicio","mantenimiento_programado"]);
 const denied=res();await handler(req({action:"rows",dataset:"rma15_jm",limit:10,offset:0}),denied);assert.equal(denied.statusCode,403);
});
