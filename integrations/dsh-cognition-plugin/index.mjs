import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';

export const name='fish-rings-link';
export const inject=['llm'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const validText=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n;
function preparedInput(messages,attemptId){
 // DSH system messages are complete snapshots: several leading messages would
 // replace one another in the adapter. This one-shot bridge has additive parts.
 const system=[],dialogue=[];let started=false;
 for(const [i,m] of messages.entries()){
  if(m.role==='system'){if(started)throw Error('invalid_request');system.push(m.content.map(c=>c.text).join(''));continue;}
  started=true;
  dialogue.push(m.role==='assistant'?{id:attemptId+':history:'+i,role:'assistant',content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m);
 }
 if(!dialogue.length)throw Error('invalid_request');
 return {...(system.length?{system:system.join('\n\n')}:{}),messages:dialogue};
}
function usageOf(x){
 if(!x||typeof x!=='object')return null;
 const result={};for(const k of ['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens'])if(Number.isSafeInteger(x[k])&&x[k]>=0)result[k]=x[k];
 const charge=x.charge;
 if(charge&&/^[A-Z]{3}$/.test(charge.currency)&&Number.isSafeInteger(charge.amountMicros)&&charge.amountMicros>=0)result.charge={currency:charge.currency,amountMicros:charge.amountMicros};
 return Object.keys(result).length?result:null;
}
// Only this bridge calls the selected DSH adapter. It does not register tools,
// system-prompt callbacks or listeners on the user's existing sessions.
export async function startBridge(llm,{port=49177,pairCode,timeoutMs=60000,listen=true,maxOutputTokens=2048,attachments}={}){
 if(!Number.isInteger(port)||port<0||port>65535||!/^\w{64}$/.test(pairCode??'')||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>120000)throw Error('invalid_link_config');
 if(!Number.isInteger(maxOutputTokens)||maxOutputTokens<128||maxOutputTokens>8192)throw Error('invalid_link_config');
 const attempts=new Map(),active=new Set();let origin,closing=false;
 async function dispatch(b,image){
  if(!/^[a-f0-9-]{36}$/.test(b.attemptId??'')||!validText(b.provider,200)||!validText(b.model,200)||!Array.isArray(b.messages)||!b.messages.length||JSON.stringify(b.messages).length>70000||b.tools?.length||!Number.isInteger(b.maxTokens)||b.maxTokens<128||b.maxTokens>maxOutputTokens)throw Error('invalid_request');
  for(const m of b.messages)if(!['system','user','assistant'].includes(m.role)||!Array.isArray(m.content)||m.content.some(c=>c.type!=='text'||typeof c.text!=='string'))throw Error('invalid_request');
  if(b.reasoningEffort!==undefined&&!validText(b.reasoningEffort,60))throw Error('invalid_request');
  if(b.receiptKey!==undefined&&(typeof b.receiptKey!=='string'||!/^[a-f0-9]{64}$/.test(b.receiptKey)))throw Error('invalid_request');
  const input=preparedInput(b.messages,b.attemptId);
  if(image&&(!attachments||input.messages.at(-1)?.role!=='user'))throw Error('invalid_request');
  const originalSha256=image&&createHash('sha256').update(image).digest('hex');
  const signature=image?hash({b,originalSha256}):hash(b),old=attempts.get(b.attemptId);
  if(old){if(old.signature!==signature)throw Error('attempt_conflict');return old.promise;}
  if(active.size||closing)throw Error('link_busy');
  // Keep the bounded dedup ledger for this plugin lifetime. Never evict IDs and
  // silently spend again; a fresh product attempt must be explicit.
  if(attempts.size>=500)throw Error('link_ledger_full');
  const controller=new AbortController();active.add(controller);
  let text='',usage=null,dispatched=false,route=null,finish=null,firstTextMs=null;const started=performance.now();
  const timing=()=>({firstTextMs,totalMs:Math.round(performance.now()-started),shortReplyTargetMs:5000});
  const aborted=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve({ok:false,code:'model_timeout',dispatched,usage,route,timing:timing()}),{once:true}));
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const work=(async()=>{
   try{
    const cfg={provider:b.provider,model:b.model,maxTokens:b.maxTokens,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};
    const prepared=await llm.prepareCall(cfg,controller.signal);route=prepared.config;
    let photo;
    if(image){
     if(!prepared.inputModalities?.includes('image'))return {ok:false,code:'model_text_only',dispatched:false};
     const attachment=await attachments.saveImage({data:image,mediaType:'image/png',name:'photo.png'});
     const last=input.messages.at(-1);
     input.messages[input.messages.length-1]={...last,content:[...last.content,{type:'image',attachment}]};
     photo={originalSha256,attachment};
    }
    controller.signal.throwIfAborted();dispatched=true;
    for await(const chunk of prepared.stream({...prepared.config,...input,tools:[],signal:controller.signal})){
     if(chunk.type==='usage'){
      const reported=usageOf(chunk.usage);
      if(reported)usage={...usage,...reported};
      continue;
     }
     // Some adapters finish reporting usage after cancellation. Drain only accounting.
     if(controller.signal.aborted)continue;
     if(chunk.type==='text-delta'){if(chunk.text&&firstTextMs===null)firstTextMs=Math.round(performance.now()-started);text+=chunk.text;if(text.length>24000)throw Error('output_limit');}
     if(chunk.type==='tool-call-delta'||(chunk.type==='block-start'&&chunk.blockType==='tool-call'))throw Error('unexpected_tool');
     if(chunk.type==='finish')finish=chunk.reason;
     // Reasoning deltas and provider error payloads are deliberately not logged.
    }
    controller.signal.throwIfAborted();
    const kind=typeof finish==='string'?finish:finish?.kind;
    if(!['stop','completed'].includes(kind))return {ok:false,code:'incomplete_output',dispatched,usage,route,timing:timing()};
    return {ok:true,...(photo?{photo}:{}),text,usage,route,dispatched,timing:timing(),requestSha256:hash({route,...input,tools:[]}),boundary:'DSH llm prepared-call input; additive leading system parts joined once; provider HTTP serialization not captured'};
   }catch{return {ok:false,code:controller.signal.aborted?'model_timeout':'model_failed',dispatched,usage,route,timing:timing()};}
   finally{active.delete(controller);}
  })();
  // A non-cooperative adapter cannot hang the HTTP caller. It keeps the busy
  // slot until it really stops, so timing out cannot open overlapping dispatches.
  const promise=Promise.race([work,aborted]).finally(()=>clearTimeout(timer));
  const entry={signature,promise,controller,receiptKey:b.receiptKey,usage:()=>usage};
  attempts.set(b.attemptId,entry);
  promise.then(result=>{entry.result=result;},()=>{});
  return promise;
 }
 function lookup({attemptId,receiptKey}){
  const entry=attempts.get(attemptId);
  if(!entry?.receiptKey||typeof receiptKey!=='string'||!/^[a-f0-9]{64}$/.test(receiptKey)||
   !timingSafeEqual(Buffer.from(receiptKey),Buffer.from(entry.receiptKey)))return {state:'unavailable'};
  return entry.result?{state:'received',response:{...entry.result,usage:entry.usage()}}:{state:'pending'};
 }
 async function models(){const providers=llm.listProviders(),routes=[];for(const p of providers.slice(0,30)){const provider=p.id??p.name;try{for(const m of (await llm.listModels(provider)).slice(0,100))routes.push({provider,model:m.id??m.name,label:m.name??m.id});}catch{}}return {ok:true,routes};}
 const server=createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  const auth=req.headers.authorization??'',expected='Bearer '+pairCode;
  if(req.headers.host!==new URL(origin).host||req.headers.origin||req.method!=='POST'||Buffer.byteLength(auth)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(auth),Buffer.from(expected)))return send(403,{ok:false,code:'link_denied'});
  try{
   if(!req.headers['content-type']?.startsWith('application/json'))throw Error('invalid_request');
   let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>100000)return send(413,{ok:false,code:'input_limit'});chunks.push(c);}
   const b=JSON.parse(Buffer.concat(chunks).toString());
   if(req.url==='/models'){
    const providers=llm.listProviders(),routes=[];
    for(const p of providers.slice(0,30)){const provider=p.id??p.name;try{for(const m of (await llm.listModels(provider)).slice(0,100))routes.push({provider,model:m.id??m.name,label:m.name??m.id});}catch{/* An unavailable provider is not a configured route. */}}
    return send(200,{ok:true,routes});
   }
   if(req.url==='/receipt')return send(200,lookup(b));
   if(req.url==='/cancel'){attempts.get(b.attemptId)?.controller.abort();return send(200,{ok:true});}
   if(req.url!=='/call')return send(404,{ok:false,code:'not_found'});
   return send(200,await dispatch(b));
  }catch(e){return send(400,{ok:false,code:['invalid_request','attempt_conflict','link_busy','link_ledger_full'].includes(e.message)?e.message:'link_failed'});}
 });
 server.requestTimeout=130000;server.headersTimeout=10000;
 if(listen)await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});origin=listen?'http://127.0.0.1:'+server.address().port:null;
 async function callWithImage(b,png){
  if(!Buffer.isBuffer(png)||!png.length||png.length>6_000_000)throw Error('invalid_request');
  return dispatch(b,Buffer.from(png));
 }
 return {origin,call:b=>dispatch(b),callWithImage,models,lookup,cancel(id){attempts.get(id)?.controller.abort();},async close(){closing=true;for(const c of active)c.abort();if(listen){server.closeIdleConnections();await new Promise(r=>server.close(r));}}};
}
export async function apply(ctx,config){const bridge=await startBridge(ctx.llm,config);ctx.effect(()=>()=>bridge.close());}
