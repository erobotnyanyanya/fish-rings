import {modelBilling} from '../../claude-code/product/memory-tree/model-billing.mjs';

export function nativeLink(db,bridge,billing=modelBilling(db)){
 // DSH accepts one stream on this bridge. Give interactive calls the next slot.
 const foreground=[],background=[];
 let active=false;
 async function paid(request,signal,interactive=false,expectedRoute){
  signal?.throwIfAborted();
  if(active){
   const queue=interactive?foreground:background;
   await new Promise((resolve,reject)=>{
    function start(){signal?.removeEventListener('abort',cancel);resolve();}
    function cancel(){const i=queue.indexOf(start);if(i>=0)queue.splice(i,1);reject(signal.reason);}
    queue.push(start);signal?.addEventListener('abort',cancel,{once:true});
   });
  }
  active=true;
  const cancel=()=>bridge.cancel(request.attemptId);
  try{
   signal?.throwIfAborted();
   if(expectedRoute&&JSON.stringify(route())!==JSON.stringify(expectedRoute))throw Error('link_route_changed');
   signal?.addEventListener('abort',cancel,{once:true});
   return await billing.dispatch(request,r=>bridge.call(r));
  }finally{
   signal?.removeEventListener('abort',cancel);
   const next=foreground.shift()??background.shift();
   if(next)next();else active=false;
  }
 }
 db.exec('CREATE TABLE IF NOT EXISTS dsh_native_route(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const route=()=>{const row=db.prepare('SELECT data FROM dsh_native_route WHERE slot=1').get();return row?JSON.parse(row.data):null;};
 const state=()=>({prepared:true,integration:'dsh-native',route:route()});
 async function callForSession(a,signal){
  return paid({attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]},signal,true);
 }
 return {state,prepare:state,models:()=>bridge.models(),
  async reviewModels(){
   const {routes}=await bridge.models();
   return routes.filter(x=>x.provider!=='fish-rings-local-recorder');
  },
  async choose(b){const list=await bridge.models();if(!list.routes.some(x=>x.provider===b.provider&&x.model===b.model))throw Error('link_route_missing');
   if(b.reasoningEffort!==undefined&&(typeof b.reasoningEffort!=='string'||b.reasoningEffort.length>60))throw Error('cognition_invalid');
   const selected={provider:b.provider,model:b.model,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};
   db.prepare('INSERT INTO dsh_native_route VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(selected));return state();
  },
  async lookupBackground({id,receiptKey}){const receipt=await bridge.lookup({attemptId:id,receiptKey});if(receipt?.state==='received')billing.observe(id,receipt.response);return receipt;},
  async callBackground(a,signal){
   const selected=a.route??route();if(!selected||!['journal','high','max'].includes(a.effort))throw Error('link_route_missing');
   const {provider,model}=selected;
   const compact=a.contextReview===true&&!a.route&&a.effort==='journal'&&provider==='deepseek-official'&&model==='deepseek-flash';
   const reasoningEffort=compact?'off':a.route?.reasoningEffort??(a.effort==='journal'?(selected.reasoningEffort??'high'):a.effort);
   return paid({attemptId:a.id,receiptKey:a.receiptKey,provider,model,reasoningEffort,maxTokens:a.maxTokens??(compact?1200:8192),messages:a.wire.messages,tools:[]},signal,false,a.route?undefined:selected);
  },
  callForSession,
  async call(a,signal){if(JSON.stringify(route())!==JSON.stringify(a.route))throw Error('link_route_changed');
   return paid({attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]},signal,true,a.route);
  }
 };
}
