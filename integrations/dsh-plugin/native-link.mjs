import {modelBilling} from '../../claude-code/product/memory-tree/model-billing.mjs';

export function nativeLink(db,bridge,billing=modelBilling(db)){
 const paid=request=>billing.dispatch(request,r=>bridge.call(r));
 db.exec('CREATE TABLE IF NOT EXISTS dsh_native_route(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const route=()=>{const row=db.prepare('SELECT data FROM dsh_native_route WHERE slot=1').get();return row?JSON.parse(row.data):null;};
 const state=()=>({prepared:true,integration:'dsh-native',route:route()});
 async function callForSession(a,signal){
  signal?.throwIfAborted();const cancel=()=>bridge.cancel(a.id);signal?.addEventListener('abort',cancel,{once:true});
  try{return await paid({attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]});}finally{signal?.removeEventListener('abort',cancel);}
 }
 return {state,prepare:state,models:()=>bridge.models(),
  async choose(b){const list=await bridge.models();if(!list.routes.some(x=>x.provider===b.provider&&x.model===b.model))throw Error('link_route_missing');
   if(b.reasoningEffort!==undefined&&(typeof b.reasoningEffort!=='string'||b.reasoningEffort.length>60))throw Error('cognition_invalid');
   const selected={provider:b.provider,model:b.model,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};
   db.prepare('INSERT INTO dsh_native_route VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(selected));return state();
  },
  async lookupBackground({id,receiptKey}){const receipt=await bridge.lookup({attemptId:id,receiptKey});if(receipt?.state==='received')billing.observe(id,receipt.response);return receipt;},
  async callBackground(a,signal){
   const selected=route();if(!selected||!['journal','high','max'].includes(a.effort))throw Error('link_route_missing');
   const reasoningEffort=a.effort==='journal'?(selected.reasoningEffort??'high'):a.effort;
   const cancel=()=>bridge.cancel(a.id);signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});
   try{return await paid({attemptId:a.id,receiptKey:a.receiptKey,...selected,reasoningEffort,maxTokens:8192,messages:a.wire.messages,tools:[]});}
   finally{signal?.removeEventListener('abort',cancel);}
  },
  callForSession,
  async call(a,signal){if(JSON.stringify(route())!==JSON.stringify(a.route))throw Error('link_route_changed');
   return callForSession(a,signal);
  }
 };
}
