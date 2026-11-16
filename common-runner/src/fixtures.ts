import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Obj } from './client.js';
export const lab=resolve(import.meta.dirname,'../../..');
export const fixture=JSON.parse(readFileSync(join(lab,'common-input/fixtures/fixture-data.json'),'utf8')) as Obj;
export const catalog=JSON.parse(readFileSync(join(lab,'common-input/fixtures/case-catalog.json'),'utf8')) as Obj;
export const sha=(x:string|Buffer):string=>createHash('sha256').update(x).digest('hex');
export function authority():Obj {
 const a=structuredClone(fixture);
 delete a.payloads;delete a.contextExamples;
 a.scopeRuleDomains={'owner-test':['owner-content','owner-actions','owner-authorization'],'group-test':['group-content','group-authorization']};
 a.requiredRuleDomains={'owner-test':Object.fromEntries(['read_original','read_relation','derive','append_relation','replace_relation','inspect'].map(x=>[x,['owner-content','owner-authorization']]))};
 a.requiredRuleDomains['owner-test'].save_original=['owner-authorization'];a.requiredRuleDomains['owner-test'].control=['owner-content','owner-authorization'];
 // Capability operations, purposes and targets remain byte-for-byte equivalent to the frozen input.
 return a;
}
export const context=(purpose='history',refs=['owner-read'],scopeId='owner-test',principalRef='actor-owner'):Obj=>
 ({principalRef,scopeId,purpose,capabilityRefs:refs,logicalSessionId:'S1',decisionTick:10,recoveryEvidenceRefs:[]});
export const archive=():Obj=>context('archive',['owner-save']);
export const controlContext=():Obj=>context('control',['owner-control']);
export const relationContext=():Obj=>context('interpretation',['owner-read','owner-append','owner-replace-model']);
export const group=(purpose='history'):Obj=>context(purpose,['group-normal'],'group-test','actor-group');
export function record(payload='short',extra:Obj={}):Obj {
 const p=fixture.payloads[payload];
 return {schemaVersion:1,kind:'original',writer:'fixture-owner',speaker:'fixture-owner',subjects:null,
   formation:{mode:'statement',basisRefs:[],unknownDimensions:['subjects']},payload:{encoding:p.encoding,bytesBase64:p.bytesBase64},
   displayTime:{text:'fixture original display text, not a clock',source:'fixture'},...extra};
}
export function relation(targets:string[],extra:Obj={}):Obj {
 return record('mixed',{kind:'relation',relation:{relationType:'interpretation',chainId:'chain-model',targets:targets.map(eventId=>({eventId})),resolution:targets.length?'resolved':'unresolved',basisRefs:[],supersedes:[],...extra}});
}
export function localIdentity(id:string):string{return JSON.stringify(['local','actor-owner',id]);}
export function recoveryEvidence(includeRead=true,extraCaps:Obj[]=[]):Obj {
 const a=authority();
 const base=fixture.independentRecoveryEvidenceExample;
 // CT-01: these two recovery capabilities already exist in the frozen create authority. An open may only add NEW IDs.
 return {capabilities:structuredClone(extraCaps),
   evidence:[{...base,id:'write',operations:['save_original'],purposes:['archive'],coveredSourceSet:['N','M','O','U','N-no-time'],coveredRuleDomains:['owner-authorization']},
     ...(includeRead?[{...base,id:'read'}]:[])],
   sourceMembership:['N','M','O','U','N-no-time'].map(sourceSet=>({identity:localIdentity(sourceSet),sourceSet,scopeId:'owner-test',principalRef:'actor-owner'}))};
}
