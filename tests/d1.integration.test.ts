import{beforeAll,describe,it,expect,vi}from"vitest";
import{env}from"cloudflare:workers";
import{applyD1Migrations}from"cloudflare:test";
import{app,analysisSchema}from"../server/index";
const db=(env as any).DB,stamp=Math.floor(Date.now()/1000),rand=()=>crypto.randomUUID();
beforeAll(async()=>{await applyD1Migrations(db,(env as any).TEST_MIGRATIONS)});
describe("Cloudflare D1 integration invariants",()=>{
it("enforces a strict three-use monthly free quota under concurrent requests",async()=>{const subject="quota-"+rand(),device="device-"+rand(),month=Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),1)/1000;const insert=()=>db.prepare("INSERT INTO usage_logs(id,subject_hash,device_hash,created_at,input_kind,status) SELECT ?,?,?,?,'text','accepted' WHERE NOT EXISTS(SELECT 1 FROM subscriptions WHERE subject_hash=? AND expires_at>?) AND (SELECT COUNT(*) FROM usage_logs WHERE subject_hash=? AND created_at>=? AND status!='failed')<3 AND (SELECT COUNT(*) FROM usage_logs WHERE subject_hash=? AND created_at>? AND status!='failed')<3").bind(rand(),subject,device,stamp,subject,stamp,subject,month,subject,stamp-60).run();const results:any[]=await Promise.all(Array.from({length:12},insert));expect(results.reduce((n,r)=>n+(r.meta.changes||0),0)).toBe(3);const count=await db.prepare("SELECT COUNT(*) n FROM usage_logs WHERE subject_hash=? AND created_at>=? AND status!='failed'").bind(subject,month).first();expect(count?.n).toBe(3);await db.prepare("DELETE FROM usage_logs WHERE subject_hash=?").bind(subject).run()});
it("does not count failed Gemini provider attempts toward the free monthly quota",async()=>{const subject="failed-quota-"+rand(),device="device-"+rand();await db.batch([db.prepare("INSERT INTO usage_logs(id,subject_hash,device_hash,created_at,input_kind,status) VALUES(?,?,?,?,'images','failed')").bind(rand(),subject,device,stamp),db.prepare("INSERT INTO usage_logs(id,subject_hash,device_hash,created_at,input_kind,status) VALUES(?,?,?,?,'images','success')").bind(rand(),subject,device,stamp)]);const count=await db.prepare("SELECT COUNT(*) n FROM usage_logs WHERE subject_hash=? AND created_at>=? AND status!='failed'").bind(subject,0).first();expect(count?.n).toBe(1);await db.prepare("DELETE FROM usage_logs WHERE subject_hash=?").bind(subject).run()});
it("redeems one activation code exactly once across concurrent D1 batches",async()=>{const codeId=rand(),subject="redeem-"+rand(),codeHash="hash-"+rand();await db.prepare("INSERT INTO activation_codes(id,code_hash,plan,billing_period,duration_days,created_at) VALUES(?,?,'student','month',30,?)").bind(codeId,codeHash,stamp).run();const attempts:number[]=await Promise.all(Array.from({length:8},async()=>{const token=rand(),subId=rand();const r=await db.batch([db.prepare("UPDATE activation_codes SET redeemed_at=?,redeemed_by=?,redemption_token=? WHERE code_hash=? AND redeemed_at IS NULL").bind(stamp,subject,token,codeHash),db.prepare("INSERT INTO subscriptions(id,subject_hash,plan,starts_at,expires_at,source_code_id,created_at) SELECT ?,redeemed_by,plan,?,?+duration_days*86400,id,? FROM activation_codes WHERE redemption_token=? AND redeemed_by=?").bind(subId,stamp,stamp,stamp,token,subject)]);return r[1].meta.changes||0}));expect(attempts.reduce((a,b)=>a+b,0)).toBe(1);const count=await db.prepare("SELECT COUNT(*) n FROM subscriptions WHERE source_code_id=?").bind(codeId).first();expect(count?.n).toBe(1);await db.prepare("DELETE FROM subscriptions WHERE source_code_id=?").bind(codeId).run();await db.prepare("DELETE FROM activation_codes WHERE id=?").bind(codeId).run()});
it("returns a safe missing_api_key diagnostic before reserving a free lesson",async()=>{const bindings={DB:db,ASSETS:{fetch:async()=>new Response("")},GEMINI_API_KEY:"   ",OWNER_IDENTIFIER:"",OWNER_PASSWORD_HASH:"",SESSION_SECRET:"test-session-secret"} as any;const boot=await app.request("https://example.test/api/device/bootstrap",{method:"POST"},bindings);const cookie=(boot.headers.get("Set-Cookie")||"").split(";")[0];const response=await app.request("https://example.test/api/analyze",{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookie},body:JSON.stringify({country:"اليمن",stage:"ثانوي",subject:"علوم",inputKind:"text",content:"نص الدرس التجريبي",strictTextbook:false})},bindings);const body:any=await response.json();expect(response.status).toBe(503);expect(body.diagnosticCode).toBe("missing_api_key");expect(body.error).toContain("مسؤول النظام")});
it("blocks unauthenticated access to owner admin endpoints",async()=>{const response=await app.request("https://example.test/api/admin/stats",{method:"GET"},{DB:db,ASSETS:{fetch:async()=>new Response("")},GEMINI_API_KEY:"",OWNER_IDENTIFIER:"",OWNER_PASSWORD_HASH:"",SESSION_SECRET:"test-session-secret"} as any);expect(response.status).toBe(401)});
it("validates required source provenance and all exclusive learning sections",()=>{const good={title:"Lesson",subject:"Science",level:"Grade 8",summary:{simple:"A",simpleSource:"textbook",medium:"B",mediumSource:"textbook",quick:"C",quickSource:"textbook",definitions:[{text:"D",source:"textbook"}],laws:[{text:"L",source:"extra"}]},infographic:{type:"mindmap",title:"Map",nodes:[{label:"N",detail:"D",source:"textbook"}]},flashcards:[{front:"Q",back:"A",source:"textbook"}],quiz:[{type:"mcq",question:"Q",options:["A","B"],answer:"A",explanation:"Why",source:"textbook"}],examTraps:[{trap:"T",why:"W",avoid:"A",source:"extra"}],parentHelper:{simpleExplanation:"S",analogy:"X",source:"extra",questions:[{question:"1",answer:"A",source:"textbook"},{question:"2",answer:"B",source:"textbook"},{question:"3",answer:"C",source:"textbook"}]},cramCard:{ideas:[{text:"1",source:"textbook"},{text:"2",source:"textbook"},{text:"3",source:"textbook"}],keywords:[{text:"K",source:"textbook"}],warnings:[{text:"1",source:"textbook"},{text:"2",source:"textbook"},{text:"3",source:"textbook"}]},textbookOnly:true};expect(analysisSchema.safeParse(good).success).toBe(true);expect(analysisSchema.safeParse({...good,examTraps:undefined}).success).toBe(false)});

it("protects Gemini status diagnostics for owner sessions and never returns the API key",async()=>{
const secret="test-session-secret",apiKey="private-gemini-key",id="owner-"+rand(),expires=stamp+3600,token=id+"."+expires;
const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
const sigBytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(token)));
const sig=btoa(String.fromCharCode(...sigBytes)).replace(/=/g,"").replaceAll("+","-").replaceAll("/","_");
const cookieValue=token+"."+sig,hashBytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(cookieValue)));
const sessionHash=btoa(String.fromCharCode(...hashBytes)).replace(/=/g,"").replaceAll("+","-").replaceAll("/","_");
await db.prepare("INSERT INTO owner_sessions(id,session_hash,created_at,expires_at) VALUES(?,?,?,?)").bind(id,sessionHash,stamp,expires).run();
const bindings={DB:db,ASSETS:{fetch:async()=>new Response("")},GEMINI_API_KEY:apiKey,OWNER_IDENTIFIER:"",OWNER_PASSWORD_HASH:"",SESSION_SECRET:secret} as any;
const denied=await app.request("https://example.test/api/admin/gemini-status",{method:"GET"},bindings);
expect(denied.status).toBe(401);
const models=Array.from({length:10},(_,i)=>({name:"models/gemini-"+(10-i)+"-flash",supportedGenerationMethods:["generateContent"]}));
vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({models}),{status:200})));
try{
const response=await app.request("https://example.test/api/admin/gemini-status",{method:"GET",headers:{Cookie:"hi_owner="+cookieValue}},bindings);
const body:any=await response.json();
expect(response.status).toBe(200);
expect(body.configured).toBe(true);
expect(body.httpStatus).toBe(200);
expect(body.models).toHaveLength(8);
expect(body.models.every((name:string)=>!name.startsWith("models/"))).toBe(true);
expect(JSON.stringify(body)).not.toContain(apiKey);
}finally{
vi.unstubAllGlobals();
await db.prepare("DELETE FROM owner_sessions WHERE id=?").bind(id).run();
}
});


it("runs an actual generateContent probe only for an authenticated owner and redacts the API key",async()=>{
const secret="test-session-secret",apiKey="private-gemini-probe-key",id="probe-owner-"+rand(),expires=stamp+3600,token=id+"."+expires;
const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
const sigBytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(token)));
const sig=btoa(String.fromCharCode(...sigBytes)).replace(/=/g,"").replaceAll("+","-").replaceAll("/","_");
const cookieValue=token+"."+sig,hashBytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(cookieValue)));
const sessionHash=btoa(String.fromCharCode(...hashBytes)).replace(/=/g,"").replaceAll("+","-").replaceAll("/","_");
await db.prepare("INSERT INTO owner_sessions(id,session_hash,created_at,expires_at) VALUES(?,?,?,?)").bind(id,sessionHash,stamp,expires).run();
const bindings={DB:db,ASSETS:{fetch:async()=>new Response("")},GEMINI_API_KEY:apiKey,OWNER_IDENTIFIER:"",OWNER_PASSWORD_HASH:"",SESSION_SECRET:secret} as any;
const fetcher=vi.fn()
.mockResolvedValueOnce(new Response(JSON.stringify({models:[{name:"models/gemini-2.5-flash",supportedGenerationMethods:["generateContent"]}]}),{status:200}))
.mockResolvedValueOnce(new Response(JSON.stringify({error:{code:404,message:"models/gemini-2.5-flash is not found for API version v1beta"}}),{status:404}));
vi.stubGlobal("fetch",fetcher);
try{
const denied=await app.request("https://example.test/api/admin/gemini-status?probe=1");
expect(denied.status).toBe(401);
expect(fetcher).not.toHaveBeenCalled();
const response=await app.request("https://example.test/api/admin/gemini-status?probe=1",{headers:{Cookie:"hi_owner="+cookieValue}},bindings);
const body:any=await response.json();
expect(response.status).toBe(200);
expect(body.configured).toBe(true);
expect(body.httpStatus).toBe(200);
expect(body.models).toEqual(["gemini-2.5-flash"]);
expect(body.probeOk).toBe(false);
expect(body.probeStatus).toBe(404);
expect(body.probeUrl).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
expect(body.probeError).toContain("not found");
expect(JSON.stringify(body)).not.toContain(apiKey);
expect(String(fetcher.mock.calls[1][0])).toContain("?key="+apiKey);
}finally{
vi.unstubAllGlobals();
await db.prepare("DELETE FROM owner_sessions WHERE id=?").bind(id).run();
}
});

it("returns a JSON 404 for unknown API paths without invoking the SPA asset fallback",async()=>{const assetFetch=vi.fn(async()=>new Response("<html>SPA</html>",{headers:{"Content-Type":"text/html"}}));const bindings={DB:db,ASSETS:{fetch:assetFetch},GEMINI_API_KEY:"",OWNER_IDENTIFIER:"",OWNER_PASSWORD_HASH:"",SESSION_SECRET:"test-session-secret"} as any;const response=await app.request("https://example.test/api/not-registered",{},bindings);const body:any=await response.json();expect(response.status).toBe(404);expect(body.diagnosticCode).toBe("api_route_not_found");expect(assetFetch).not.toHaveBeenCalled()});

});