// Run with node --test scripts/studio.test.cjs. No live Firebase or Telegram calls.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = p => fs.readFileSync(require("node:path").resolve(__dirname,"..",p),"utf8");
const env = vm.createContext({Response,Headers,crypto,TextEncoder,console,URL,window:{}});
vm.runInContext(read("cloudflare-worker.js").replace("export default {","const worker = {"),env);
vm.runInContext(read("docs/js/offline.js"),env);
const offline = env.window.ZimmerOffline;
const rows = {
  lens_r80:{group:"lens",code:"r80",name:"Bi-LED",price:1200000},
  inner_black:{group:"inner",code:"black",name:"Mat",price:50000},
  ring_glow:{group:"ring",code:"glow",name:"Ochki",price:200000},
  finish_red:{group:"finish",code:"black",name:"Qizil",hex:"#ff0000",price:15000},
  glass:{group:"glass",name:"Shisha",price:300000},
  housing:{group:"housing",name:"Korpus",price:350000},
  s_filter:{group:"section",name:"Filtr",price:0,required:1},
  v_uv:{group:"s_filter",name:"UV",quality:"Premium",price:135000},
};
Object.values(rows).forEach((r,sort)=>Object.assign(r,{sort,is_active:1}));
const snapshot = {_studio:{revision:1,rows}};
const car = {id:1,name:"Cobalt",glass_price:100000};
env.rtdbGetStrict = async (_,path)=>path.endsWith("/cars")?{1:car}:snapshot;
env.commitBiledRecord = async (a,b,c,d,record)=>record;
const pick = {v:3,revision:1,lens:"lens_r80",inner:"inner_black",ring:"ring_glow",
  glow:"#eeeeee",finish:"black",finish_id:"finish_red",glass:true,extras:["v_uv"],total:1700000};
const order = changes => env.createStudioOrder({},{},"",{user:{id:1}},
  {car_id:1,client_key:"abcdefghijklmnop",studio:{...pick,...changes}},"+998900000000");

test("Legacy prices survive and deleted defaults stay deleted",()=>{
  const old = {lens_r80:{price:42}};
  assert.equal(offline.buildStudio(old).lenses[1].price,42);
  assert.equal(env.studioCatalog(old).lens_r80.price,42);
  assert.equal(offline.buildStudio(snapshot).lenses.length,1);
  assert.equal(env.studioCatalog(snapshot).lens_r50,undefined);
});
test("Reject invalid snapshots before writing",()=>{
  assert.equal(env.validateStudio(rows),null);
  for(const bad of [{price:-1},{price:0.1},{group:"s_missing"},{hex:"red"},{admin:true},{is_active:0}])
    assert.ok(env.validateStudio({...rows,v_uv:{...rows.v_uv,...bad}}));
});
test("Worker prices extras, paint and car-specific glass, preserving order details",async()=>{
  const rec = await order({});
  assert.equal(rec.total,1700000);
  assert.equal(rec.glass_price,100000);
  assert.equal(rec.shroud_price,215000);
  assert.match(env.biledParts(rec).join(" "),/Filtr · UV · Premium/);
  assert.ok(rec.request_hash);
});
test("Reject invalid, stale, duplicate or incomplete selections",async()=>{
  for (const change of [{total:1},{v:2},{revision:0},{extras:[]},{extras:["v_uv","v_uv"]},
    {extras:["glass"]},{extras:["fake"]},{finish_id:null},{lens:"lens_r50"},{glow:"red"}])
    assert.equal((await order(change)).status,409,JSON.stringify(change));
});
test("An optional filter can be skipped and disabled rows are rejected",async()=>{
  const raw=env.studioCatalog(snapshot);
  raw.s_filter.required=0;
  assert.equal(env.studioExtras(raw,[]).length,0);
  raw.v_uv.is_active=0;
  assert.equal(env.studioExtras(raw,["v_uv"]),null);
});
test("Revision and ETag conflicts never silently overwrite a newer edit",async()=>{
  env.rtdbGetEtag=async()=>({value:{revision:1},etag:"old"});
  let writes=0;
  env.rtdbPutIfMatch=async (_,path,value,token,etag)=>{
    writes++;
    assert.equal(value.revision,2);
    assert.equal(etag,"old");
    return new Response(null,{status:412});
  };
  for(const revision of [0,1])
    assert.equal((await env.saveStudioCatalog({},"",{rows,revision},1)).status,409);
  assert.equal(writes,1);
});
