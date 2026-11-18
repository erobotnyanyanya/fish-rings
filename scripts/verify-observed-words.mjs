import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Read only the replaceable vocabulary context. An older user message may
// legitimately contain the same words in this session's transcript.
function hints(receipt){
 const marker='当前对象的用词提示（多义时先确认）：';
 const blocks=receipt.wire.messages.flatMap(m=>Array.isArray(m.content)?m.content.map(v=>v.text):[m.content])
  .filter(t=>typeof t==='string'&&t.includes(marker));
 assert.equal(blocks.length,1);
 return JSON.parse(blocks[0].split(marker)[1].split('\n')[0]);
}

export async function verifyObservedWords({invoke,send}){
 const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
 await invoke('/api/library/watch-words',{channel,enabled:true});
 const term='合成小潮钟';
 await send(channel,'我说的「'+term+'」是指拍照前先对时间。');
 let item;
 for(let i=0;i<80&&!item;i++){
  const page=await invoke('/api/library/word-suggestions',{channel});
  item=page.suggestions.find(v=>v.term===term);
  if(!item)await new Promise(r=>setTimeout(r,250));
 }
 assert.ok(item,'未发现合成用词候选');
 assert.ok(!hints(await send(channel,'今天要用'+term+'吗？')).some(v=>v.term===term));
 await invoke('/api/library/decide-word',{channel,id:item.id,choice:'accept',confirm:true});
 assert.deepEqual(hints(await send(channel,'说说'+term)).find(v=>v.term===term)?.meanings,['拍照前先对时间']);
 const meanings=await invoke('/api/library/language',{channel}),entry=meanings.find(v=>v.term===term);
 const change={channel,id:entry.id,meaning:'出发前对表',expectedRevision:entry.revision,operationId:randomUUID(),confirm:true};
 const revised=await invoke('/api/library/correct-word',change);
 assert.equal((await invoke('/api/library/correct-word',change)).id,revised.id);
 const injected=hints(await send(channel,'再说说'+term));
 assert.deepEqual(injected.find(x=>x.term===term)?.meanings,['出发前对表']);
 const history=await invoke('/api/library/word-history',{channel,id:revised.id});
 assert.deepEqual(history.versions.map(v=>v.meaning),['出发前对表','拍照前先对时间']);
 await invoke('/api/library/watch-words',{channel,enabled:false});
 return {observed:true,heldUntilConfirmed:true,correctedOnWire:true,history:true,repeatAppliedOnce:true};
}
