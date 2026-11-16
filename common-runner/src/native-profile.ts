import type {Obj} from './client.js';
// Candidate transport/field mappings only. Raw frames remain the audit authority.
// No record, capability, target, membership, receipt or expected answer is synthesized here.
export class MappingBlocked extends Error { constructor(message:string){super(message);this.name='MappingBlocked';} }
export function nativeResult(raw:Obj,profile:string):Obj {
 if(profile!=='claude-native')return raw;
 const r=structuredClone(raw);
 // Native read items place the saved fields directly beside the envelope. Only move fields actually present.
 if(r.payload&&r.kind){r.record=Object.fromEntries(['schemaVersion','kind','writer','speaker','subjects','formation','payload','displayTime','media','relation','behaviorPolicyRef','sourceProvenance','extension'].filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]]));}
 if(Array.isArray(r.items))r.items=r.items.map((x:Obj)=>nativeResult(x,profile));
 if(Array.isArray(r.relations?.items))r.relations.items=r.relations.items.map((x:Obj)=>nativeResult(x,profile));
 if(r.storeStatus&&typeof r.storeStatus==='object')r.storeStatus=r.storeStatus.status;
 if(r.knownCommitState!==undefined)r.commit=r.knownCommitState;
 if(r.operationLookup!==undefined)r.operationResult=r.operationLookup;
 if(r.eligibility?.eligible!==undefined)r.eligibility.active=r.eligibility.eligible;
 if(r.relationState&&typeof r.relationState==='object')r.relationState=r.relationState.state;
 // inspectStatus names the same captured control watermark under store.heads.
 if(r.status==='status'&&r.store?.heads?.controlHead!==undefined)r.coverage={...r.coverage,controlHead:r.store.heads.controlHead,logHead:r.store.heads.logHead};
 return r;
}
export function assertNativeInput(command:string,input:Obj):void {
 // seal-v8 D4 supports trusted canonical membership at create/open. Keep it in that channel unchanged.
 if(input.recoveryDeclaration?.knownOldBackup!==undefined&&
   (command!=='open'||input.recoveryDeclaration.knownOldBackup!==true||Object.keys(input.recoveryDeclaration).length!==1))
  throw new MappingBlocked('Recovery declaration needs an explicit scope mapping; refusing to discard additional fields');
}
export function nativeInput(command:string,input:Obj):Obj {
 assertNativeInput(command,input);
 if(input.recoveryDeclaration?.knownOldBackup===true)return {...input,recoveryDeclaration:{kind:'restored_from_old_backup',affectedScopes:['owner-test'],independentScopes:['group-test'],basis:'common-runner explicitly declared synthetic owner-test old backup'}};
 return input;
}
export function nativePlan(plan:Obj[]):Obj[] {
 return plan.map(p=>{
  if(p.hookId.startsWith('FAIL-')){
   if(!['FAIL-BUSY','FAIL-PERM','FAIL-FULL'].includes(p.hookId))throw new MappingBlocked('CT-17 names only FAIL-BUSY / FAIL-PERM / FAIL-FULL');
   // CT-17 defines only these four fields. Native failure hooks throw without a parent continuation.
   return {hookId:p.hookId,operationClass:p.operationClass,operationIdentity:p.operationIdentity,occurrence:p.occurrence};
  }
  return {...p,hookId:p.hookId==='F10-read-return'?'F10-read-before-return':p.hookId,action:'pause'};
 });
}
export function nativeScenarioBlock(id:string):string|null {
 // seal-v8 D6 includes relations in archive. Preserve the original stream assertions.
 // CT-17/18 now define the formerly blocked failure hooks and generated/sent source keys.
 return null;
}
