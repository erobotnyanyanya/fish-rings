import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {MemoryTree,RUNS} from './index.mjs';
import {createDraftRelease,validateDraftSnapshot} from './draft-release.mjs';

test('draft release preserves the published archive and advances the reviewed draft only for its own release',async t=>{
 const home=await mkdtemp(join(RUNS,'draft-release-')),tree=await MemoryTree.create(join(home,'owner'),{dataHome:home});
 t.after(()=>tree.close());
 const rows=[];
 for(const [id,text] of [['one','洗车以后先去睡。'],['two','车洗好了，下午再说。']]){
  const src=await tree.appendOriginal(text,id,true);
  rows.push({sourceId:src.eventId,path:'memories/'+id+'.md',offlinePath:'originals/'+id+'.txt',quote:text});
 }
 const baseNotes=rows.map(row=>({path:row.path,title:row.quote,text:row.quote,topic:'owner',sourceIds:[row.sourceId]}));
 const base=await tree.draft(baseNotes,null),review=await tree.review(base.candidateId),previous=await tree.publish(review.reviewId,0);
 const control=await tree.head();
 const record={id:'review-sample',title:'洗完车先睡',summary:'洗车后先去睡，下午再说。',documentId:'doc-1',scope:'owner',sources:rows};
 let approved=false;
 const text='### '+record.title+'\n\n<!-- fish-rings-event:'+record.id+' -->\n\n'+record.summary+'\n'+rows.map(row=>'\n> '+row.quote+'\n\n- [原话](../../'+row.offlinePath+')\n').join('');
 const release=createDraftRelease(tree,{refinement:{reviewedEvents:async()=>[record]},workspace:{
  catalog:async()=>({id:'bundle',documents:[{id:'doc-1',scope:'owner',label:'日常/休息'}]}),
  revision:async()=>'draft-revision',read:async()=>({text:approved?text:text.replace('<!-- fish-rings-event:'+record.id+' -->',''),sources:rows,revision:'draft-revision'}),
  original:async ref=>({text:rows.find(row=>row.sourceId===ref.sourceId).quote})
 }});
 assert.equal((await release.status()).status,'empty');
 approved=true;
 const preview=await release.status();
 assert.equal(preview.status,'preview');
 assert.equal(preview.items[0].originals,2);
 await assert.rejects(release.publish({previewHash:preview.previewHash,generation:1}),/knowledge_confirmation/);
 let mapped=await release.publish({previewHash:preview.previewHash,generation:1,confirmed:true});
 assert.equal(mapped.generation,2);
 assert.equal((await release.status()).status,'published');
 await validateDraftSnapshot(tree,previous.snapshotId,control);
 const {view,entries}=await tree.openEntries();
 try{
  assert.equal(entries.length,3);
  const event=entries.find(row=>row.path==='confirmed/review-sample.md');
  assert.equal(event.provenance.audience,'owner-private');
  assert.deepEqual(event.originals.map(s=>s.eventId),rows.map(r=>r.sourceId));
 }finally{await tree.release(view.viewId);}
});

