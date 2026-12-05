import assert from 'node:assert/strict';
import test from 'node:test';
import {eventReviewBatches,eventReviewRequest,eventVerificationRequest,parseEventReview,parseEventVerification} from './event-preview.mjs';

function memo(path,scope,speaker,quote){
 return {path,status:'ready',topic:scope,provenance:{kind:'portable_import',exportLibrary:'fish-memory-store'},
  originals:[{eventId:path,text:speaker?speaker+'：'+quote+'\n'+quote:quote}]};
}

test('event review separates private and archived speakers, and rejects invented or identical quotes',()=>{
 const a='刚提交了贴图发送重试的补丁',b='装上补丁后那张贴图发出来了';
 const entries=[memo('a','owner','和主人',a),memo('b','owner','和主人',b),memo('c','qq','甲',a),
  memo('d','qq','甲',b),memo('e','qq','乙',b),memo('f','qq',null,a)];
 const plan=eventReviewBatches(entries);
 assert.deepEqual(plan.counts,{owner:2,qq:2});
 assert.deepEqual(plan.batches.map(b=>b.paths),[['a','b'],['c','d']]);
 const {paths,partition}=plan.batches[0],request=eventReviewRequest(entries,paths,partition);
 assert.throws(()=>eventReviewRequest(entries,['a','c'],partition),/source_unavailable/);
 assert.deepEqual(request.wire.items,[[0,a],[1,b]]);
 const links=parseEventReview(request,JSON.stringify({links:[
  [0,1,'result','安装后重试贴图发送取得了结果',a,b],
  [0,1,'result','安装后重试贴图发送取得了结果',a,'编造了一段不曾保存的原话'],
  [0,0,'continues','同一条来源不能形成前因后续',a,a],
  [0,1,'same_topic','同主题不能生成强关联',a,b]
 ]}));
 assert.equal(links.length,1);
 assert.equal(links[0].kind,'preview_content');
 assert.deepEqual(links[0].basis,[{sourceId:'a',quote:a},{sourceId:'b',quote:b}]);
 const checking=eventVerificationRequest(entries,paths,partition,links);
 assert.ok(!JSON.stringify(checking.wire).includes(links[0].reason));
 assert.deepEqual(parseEventVerification(checking,JSON.stringify({approved:[[0,'贴图补丁','贴图发出','提交补丁之后贴图发送成功']]})),[]);
 assert.equal(parseEventVerification(checking,JSON.stringify({approved:[[0,'贴图发送重试的补丁','那张贴图发出来了','两段都提到了补丁和重试贴图']]})).length,1);
});
