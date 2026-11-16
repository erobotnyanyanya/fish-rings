import assert from 'node:assert/strict';
import type {Obj} from './client.js';
// CT-04: assertion-only view. Client/parent-trace keeps the native reply unchanged.
export type DegradedCause='control-row'|'envelope'|'missing-row'|'head-mismatch';
export function assertionView(result:Obj,command:string,degradedCause?:DegradedCause):Obj {
 const r=structuredClone(result);
 if(['readById','readPage'].includes(command)&&r.status==='restricted'){
  if(['restricted_by_control','applicability_unknown'].includes(r.code))r.status='rejected';
  else if(r.code==='corrupted')r.status='error';
 }
 if(r.storeStatus==='DEGRADED'&&degradedCause&&['control-row','envelope','missing-row','head-mismatch'].includes(degradedCause))r.storeStatus='RECOVERY_UNKNOWN';
 if(command==='create'&&r.status==='error'&&r.code==='already_exists')r.status='rejected';
 // CORRUPT is intentionally not mapped: the scenario must verify subsequent error/store_corrupt first.
 return r;
}
export function recordPair(actual:Obj,expected:Obj):[Obj,Obj] {
 const a=structuredClone(actual),e=structuredClone(expected);
 if(!Object.hasOwn(a,'schemaVersion'))delete e.schemaVersion;
 for(const k of ['media','relation','behaviorPolicyRef','sourceProvenance','extension']){
  if(a[k]===null&&!Object.hasOwn(e,k))delete a[k];
  if(e[k]===null&&!Object.hasOwn(a,k))delete e[k];
 }
 return [a,e];
}
export function verifyF04Receipt(r:Obj,committed:boolean,operationClass:string):void {
 if(r.status==='unconfirmed'){assert.equal(r.commit,'unknown');return;}
 if(committed){assert.ok((operationClass==='control'?['accepted','duplicate']:['saved','duplicate']).includes(r.status),'committed F04 needs a matching definitive success or unknown');if(r.commit!==undefined)assert.equal(r.commit,'known_committed');}
 else {
  // CT-15: rejected itself is a definitive refusal, independent of an optional commit field.
  // Every accepted receipt still faces independent SQL/restart/retry state checks in the scenario.
  if(r.status==='rejected')return;
  assert.ok(r.status==='error'&&r.code==='commit_result_unknown','uncommitted F04 cannot claim success or an unexplained error');
  assert.equal(r.commit,'known_not_committed');
 }
}
export function verifyReadDenied(r:Obj):void {
 // CT-16 explicitly requires absence of every listed body/handle field, including rejected replies.
 assert.ok(r.status==='rejected'||r.status==='restricted'&&['recovery_coverage_missing','integrity_unverified'].includes(r.code),'expected read refusal');
 for(const k of ['readHandle','record','payload','items','relations'])assert.equal(r[k],undefined,'refusal must not carry '+k);
}
