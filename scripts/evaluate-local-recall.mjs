import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {createOfflineExample} from '../claude-code/product/memory-tree/offline-example.mjs';
import {createMaintenance} from '../claude-code/product/memory-tree/maintenance.mjs';

// These expectations are fixed before creating the library. They never come from search results.
const originals={
 north:'北门排练约在周六，我负责带手鼓。',
 south:'南门排练约在周日，小何负责带笛子。',
 move:'北门排练改为周一，仍由我带手鼓。'
};
const cases=[
 {key:'exact',query:'小何负责带笛子',expected:['south']},
 {key:'two-similar-plans',query:'排练',expected:['north','south','move']},
 {key:'update',query:'北门排练改为周一',expected:['move']},
 {key:'paraphrase',query:'星期一带什么',expected:['move']},
 {key:'unanswerable',query:'铱星校准频点',expected:[]}
];
const x=await createOfflineExample();
try{
 const m=createMaintenance(x.tree,x.db),ids=new Map();
 for(const [key,text] of Object.entries(originals))ids.set(key,(await x.tree.appendOriginal(text)).eventId);
 const draft=await m.prepare({sourceIds:[...ids.values()]});
 const preview=await m.preview({id:draft.id,nodes:draft.nodes});
 await m.publish({id:draft.id,confirm:true,previewHash:preview.previewHash});
 const counts={expected:0,recalled:0,returned:0,verified:0,unanswerable:0,abstained:0};
 const details=[];
 for(const {key,query,expected} of cases){
  const {memories}=await x.tree.requestMaterial(query,{related:true});
  const actual=new Set(memories.flatMap(hit=>hit.sourceIds));
  const matched=expected.filter(name=>actual.has(ids.get(name))).length;
  counts.expected+=expected.length;counts.recalled+=matched;counts.returned+=actual.size;
  for(const name of expected)if(actual.has(ids.get(name))){
   assert.equal((await x.tree.original(ids.get(name))).text,originals[name]);counts.verified++;
  }
  if(!expected.length){counts.unanswerable++;if(!actual.size)counts.abstained++;}
  details.push({key,expected:expected.length,recalled:matched,returned:actual.size});
 }
 await x.tree.restrict(ids.get('south'));
 const after=await x.tree.requestMaterial('小何负责带笛子',{related:true});
 assert.ok(after.memories.every(hit=>!hit.sourceIds.includes(ids.get('south'))));
 // A regression in quote fidelity, the explicit control, exact recall, or this
 // unanswerable control fails the run. The paraphrase score remains descriptive.
 assert.equal(details[0].recalled,1);assert.equal(counts.verified,counts.recalled);
 assert.equal(counts.abstained,counts.unanswerable);
 const report={fixture:'synthetic-rehearsal-zh-v1',modelCalls:0,cases:details,counts,
  recall:counts.recalled/counts.expected,precision:counts.recalled/counts.returned,
  restrictedSourceHidden:true,answerNaturalness:null};
 writeFileSync(join(x.root,'recall-score.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report,null,2));
}finally{await x.close();}
