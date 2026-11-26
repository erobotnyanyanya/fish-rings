import test from 'node:test';
import assert from 'node:assert/strict';
import {datedRequest,datedPhotoRecall} from './dated-recall.mjs';

test('跨月的自然纠正只接受各日唯一对应的原话；相似新原件不能替换已停用出处',async()=>{
 const at=Date.parse('2026-12-01T11:30:00+08:00'),day=86400000;
 const line='图书馆还书的顺序记反啦，木刻图册昨儿还的，今儿才还城市地图。';
 const ask='前两天跑图书馆，咱们先还了哪本，接着又还了哪本？';
 const original=(sourceId,quote,observedAt)=>({sourceId,quote,observedAt});
 const a=original('a','我去图书馆还掉木刻图册了。',at-day);
 const b=original('b','我已经把城市地图还给图书馆了。',at-1000);
 const distractor=original('x','我已经把围巾洗好了。',at-500);
 const plan=original('p','我打算明天把城市地图还了。',at-500);
 const recall=(line,at,rows)=>datedPhotoRecall({line,at,list:()=>rows,read:async x=>x});
 assert.equal(datedRequest('我在读一本书。',at),null);
 assert.equal(datedRequest('我没记错，昨天去过图书馆，今天又去了。',at),null);
 const fixed=await recall(line,at,[distractor,a,plan,b]);
 assert.deepEqual(fixed.dates,['2026-11-30','2026-12-01']);
 assert.deepEqual(fixed.items.map(x=>x.sourceId),['a','b']);
 const c={...original('c',line,at),witnessIds:['a','b']};
 const copy={...a,sourceId:'different'};
 const ambiguous=await recall(line,at,[a,copy,b]);
 assert.deepEqual(ambiguous.missing,['2026-11-30']);
 const limited=await recall(ask,at+day,[copy,b,c]);
 assert.deepEqual(limited.items.map(i=>i.sourceId),['b']);
 assert.ok(!JSON.stringify(limited).includes('木刻'));
 const unrelated=await recall('前两天的演出先唱了什么，后来呢？',at+day,[a,b,c]);
 assert.deepEqual(unrelated.items,[]);
});
