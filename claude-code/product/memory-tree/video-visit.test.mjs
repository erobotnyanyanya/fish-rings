import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createExploration} from './exploration.mjs';
import {recorderSearch,recorderWatch} from './video-visit.mjs';
import {videoCues} from '../../../dist/plugin/claude-code/product/memory-tree/video-cues.js';
import {selectHighlights} from '../../../dist/plugin/claude-code/product/memory-tree/video-highlights.js';
import {recorderFilmId,recorderSamples} from './recorder-film.mjs';
import {readDiary,findDiaryWeek} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';

import {publicCatalog,publicMetadata} from '../../../dist/plugin/claude-code/product/memory-tree/page-metadata.js';
import {publicURL} from './public-reader.mjs';
test('公开社区和商品目录只产生候选；挑中后才读取，日记能追溯理由和原页',async t=>{
 const index='https://example.org/list',post='https://news.example.com/photo',listing='https://shop.example.com/lens';
 const ld=value=>'<script type="application/ld+json">'+JSON.stringify(value)+'</script>';
 const catalog=publicCatalog(ld({'@type':'ItemList',name:'合成摄影目录',itemListElement:[
  {'@type':'ListItem',item:{'@type':'Product',name:'海边摄影镜头',url:listing}},
  {'@type':'Product',name:'摄影配件',url:'https://shop.example.com/other'},
  {'@type':'DiscussionForumPosting',headline:'海边摄影手记',url:post}]}),'text/html',index,publicURL);
 assert.deepEqual(catalog.links.map(x=>x.kind),['product','product','post']);
 assert.equal(publicCatalog(ld({'@type':'Product',name:'主商品'})+ld({'@type':'ItemList',itemListElement:[]}),'text/html',index,publicURL),null);
 const feed=publicCatalog(JSON.stringify({version:'https://jsonfeed.org/version/1.1',title:'外拍',items:[
  {url:post,content_text:'摄影小记'},{url:post,title:'重复的网址'},{url:'https://127.0.0.1/x',title:'无效'}]}),'application/feed+json',index,publicURL);
 assert.deepEqual(feed.links,[{url:post,title:'摄影小记',kind:'post'}]);
 const reads=[];
 const {ex}=setup(t,{reader:async(url,options)=>{
  reads.push(url);
  if(url===index)return {...catalog,url,retrievedAt:'2026-01-08T00:00:00Z'};
  assert.deepEqual(options.allowedOrigins,[new URL(url).origin]);
  return {...publicMetadata(ld({'@type':'Product',name:'示例镜头',description:'镜身有两道刻线。'})),url,links:[],retrievedAt:'2026-01-09T00:00:00Z'};
 }});
 const j=await ex.enqueue({channel:'owner',key:'photo',urls:[index],operationId:'catalog',discover:true});await ex.tick();
 const picks=await ex.suggest('owner');assert.deepEqual(reads,[index]);assert.equal(picks.length,3);
 const pick=picks.find(c=>c.entryKind==='product');assert.ok(pick.external);
 const permission={channel:'owner',origin:'https://shop.example.com',ids:picks.map(p=>p.id),operationId:'one-reading',confirm:true};
 await assert.rejects(ex.chooseSuggestion({...permission,origin:'https://other.example.com'}),/explore_plan_changed/);
 const [next,again]=await Promise.all([ex.chooseSuggestion(permission),ex.chooseSuggestion(permission)]);assert.equal(again.id,next.id);await ex.tick();
 assert.deepEqual(reads,[index,listing]);assert.equal((await ex.chooseSuggestion(permission)).id,next.id);await assert.rejects(ex.chooseSuggestion({...permission,origin:'https://news.example.com'}),/explore_conflict/);
 await ex.keep({id:next.id,index:0,confirm:true});
 const [note]=await ex.diaryReading('owner',next.id,'0');assert.match(note.text,/商品页面/);
 assert.equal(note.web.url,listing);assert.match(note.evidence[0].text,/合成摄影目录/);assert.match(note.evidence[0].text,/2 条可用候选/);
 assert.deepEqual(await ex.diaryReading('elsewhere',next.id,'0'),[]);
 await ex.feedback({id:j.id,useful:false,note:'不再使用这份目录'});assert.deepEqual(await ex.diaryReading('owner',next.id,'0'),[]);
});

function setup(t,overrides={}){
 const db=new Database(':memory:');db.exec('CREATE TABLE companion_evaluations(id,data); CREATE TABLE agency_intents(id,data); CREATE TABLE companion_activities(id,data); CREATE TABLE companion_activity_log(job_id,data,seq); CREATE TABLE companion_activity_reviews(seq,job,at)');
 const item={key:'photo',title:'海边摄影',choice:{status:'adopted'},sourceIds:['source']},control={hidden:false,paused:false};
 const agency={binding:async()=>({channel:'owner'}),interestInspect:async()=>({item}),interestPage:async()=>({items:[item],next:null}),context:async()=>({paused:control.paused})};
 const kept=new Map();
 const ex=createExploration({original:async id=>({text:kept.get(id),corrected:control.hidden}),
   appendOriginal:async text=>{const eventId='kept-'+kept.size;kept.set(eventId,text);return {eventId};}},db,{agency,...overrides});
 t.after(async()=>{await ex.close();db.close();});
 const queue=(operationId,mode='recorder',platform='both')=>ex.queueVisit({channel:'owner',operationId,mode,platform});
 const diary=(channel='owner')=>readDiary(db,{channel},r=>ex.diaryVisit(channel,r.id),true);
 return {ex,control,queue,diary,db};
}
test('留存的网页按阅读日入日记，隔日反馈另记；前后翻阅跳过空日和停用来源',async t=>{
 const retrievedAt='2020-04-01T17:00:00Z',url='https://example.org/spring';
 const {ex,db,control}=setup(t,{reader:async()=>({url,title:'春日记录',text:'窗边有三枝新芽。',retrievedAt})});
 const j=await ex.enqueue({channel:'owner',key:'photo',urls:[url],operationId:'read'});await ex.tick();
 const diary=(extra={},channel='owner')=>readDiary(db,{channel,...extra},r=>ex.diaryReading(channel,r.id,r.action),true);
 assert.equal((await diary()).total,0);
 await ex.keep({id:j.id,index:0,confirm:true});
 const day=(await diary()).day;assert.equal(day,'2020-04-02');
 await ex.feedback({id:j.id,useful:false,note:'以后少看介绍，多看实拍。'});
 // A prior installation stored only its last feedback; keep that dated entry on the first new response.
 db.prepare("UPDATE exploration_jobs SET data=json_set(json_remove(data,'$.feedbackHistory'),'$.feedback.at',?) WHERE id=?")
   .run(Date.parse('2023-04-08T20:00:00Z'),j.id);
 const original=await diary({day});assert.equal(original.total,1);assert.equal(original.entries[0].web.quote,'窗边有三枝新芽。');
 const resolve=r=>ex.diaryReading('owner',r.id,r.action);
 const week=(filter,channel='owner')=>findDiaryWeek(db,channel,'2020-04-04',filter,r=>ex.diaryReading(channel,r.id,r.action),true);
 assert.deepEqual((await week({query:'窗边',section:'happened'})).days.map(m=>m.day),[day]);
 assert.equal((await week({query:'窗边',section:'reflection'})).total,0);
 assert.equal((await week({query:'窗边'},'another-person')).total,0);
 assert.equal((await diary({day,filter:{query:'窗边',section:'happened'}})).entries[0].web.url,url);
 assert.equal((await week({query:'未曾出现'})).previousEnd,'2020-03-28');
 await assert.rejects(week({query:'   '}));
 const later=await diary({anchor:day,neighbor:'later'});assert.equal(later.entries[0].origin,'你的阅读反馈');
 assert.equal((await diary({anchor:later.day,neighbor:'earlier'})).day,day);
 const change={id:j.id,useful:true,note:'再读之后，例子帮到了我。',operationId:'feedback-reconsidered'};
 const update=await ex.feedback(change);
 assert.deepEqual(await ex.feedback(change),update);
 await assert.rejects(ex.feedback({...change,note:'同一回执换内容'}),/explore_conflict/);
 assert.equal(later.day,'2023-04-09');
 assert.deepEqual((await diary({day:later.day})).entries.map(line=>line.text),['以后少看介绍，多看实拍。']);
 const changed=await diary({anchor:later.day,neighbor:'later'});
 assert.deepEqual(changed.entries.map(line=>line.text),[change.note]);
 const after=await findDiaryWeek(db,'owner',changed.day,{query:'再读之后',section:'reflection'},resolve,true);
 assert.equal(after.days.length,1);
 assert.equal((await diary({day:changed.day,filter:{query:'再读之后'}})).entries.length,1);
 assert.equal((await diary({},'other')).total,0);
 control.hidden=true;assert.equal((await diary()).total,0);assert.equal((await week({query:'窗边'})).total,0);
});
test('automatic interests search both directories, prefer unseen video, produce one sourced diary receipt per completed visit',async t=>{
 const {ex,control,queue,diary}=setup(t,{videoSearch:()=>{throw Error('unexpected network');}});
 assert.equal(ex.busy(),false);assert.equal(typeof ex.suggest,'function');assert.equal(typeof ex.acceptSuggestion,'function');
 const first=await queue('first');assert.equal((await queue('first')).id,first.id);assert.equal((await diary()).total,0);
 await ex.tick();const a=await ex.inspect(first.id),page=await diary();
 assert.equal(a.visit.candidates,2);assert.equal(page.total,1);assert.equal(page.entries[0].video.synthetic,true);const entry=page.entries[0];assert.equal(entry.video.filmId,recorderFilmId);
 assert.deepEqual(entry.video.frames.map(f=>f.time),[2,27,58,69]);assert.match(entry.text,/58 秒.*蓝色.*红色.*字幕.*摄影/);
 assert.match(entry.video.frames[1].text,/19% 移到 78%/);
 assert.match(entry.video.frames[1].interestNote,/字幕提到了“摄影”/);
 assert.match(page.entries[0].evidence[0].text,/海边摄影/);assert.equal((await diary('other')).total,0);
 const next=await queue('second');await ex.tick();assert.notEqual((await ex.inspect(next.id)).visit.picked.url,a.visit.picked.url);assert.equal((await diary()).total,2);
 control.hidden=true;assert.equal((await diary()).total,0);
});
test('street visit keeps the same subtitle separate from two distinct visual actions and links uncertain footage',async t=>{
 const {ex,queue,diary,control}=setup(t,{videoSearch:()=>assert.fail('network'),videoWatch:()=>assert.fail('external video')});
 const job=await queue('street','subjects');await ex.tick();
 assert.equal((await queue('street','subjects')).id,job.id);
 const page=await diary(),entry=page.entries[0],frames=entry.video.frames;
 assert.equal(page.total,1);assert.equal(entry.video.filmId,'street-subjects-v1');
 assert.deepEqual(frames.map(f=>[f.time,f.subject.kind,f.subject.action]),[[5,'人','向右移动'],[10,'公交车','向左移动'],[19.5,undefined,undefined]]);
 assert.equal(frames[0].caption.text,frames[1].caption.text);assert.match(frames[0].caption.text,/小林正在骑自行车/);
 for(const f of frames.slice(0,2)){
  assert.doesNotMatch(f.subject.text,/小林|骑车|自行车/);
  assert.deepEqual(f.subject.anchors.map(a=>a.time),[f.time-1,f.time-.5,f.time]);
  assert.equal(f.subject.start,f.time-1);
 }
 assert.equal(frames[2].subject.status,'uncertain');assert.match(frames[2].caption.text,/递给/);
 assert.match(entry.text,/我想回看.*画面中.*当时的字幕是/);
 assert.equal((await diary('another-channel')).total,0);control.hidden=true;assert.equal((await diary()).total,0);
});
test('one unavailable platform, failed decoding and retry cannot produce invented or duplicate diary memories',async t=>{
 let reads=0;const {ex,queue,diary,control}=setup(t,{videoSearch:async(s,q)=>{if(s==='bilibili')throw Error('visit_search');return recorderSearch(s,q);},videoWatch:async()=>{if(++reads===1)throw Error('visit_media');return recorderWatch();}});
 const j=await queue('live','public');await ex.tick();const failed=await ex.inspect(j.id);
 assert.equal(failed.status,'failed');assert.deepEqual(failed.visit.unavailable,['bilibili']);assert.equal((await diary()).total,0);
 await ex.retry(j.id);await ex.tick();const done=await ex.inspect(j.id);assert.equal(done.visit.picked.url,failed.visit.picked.url);assert.equal((await diary()).total,1);
 control.paused=true;await queue('pause','public');await ex.tick();assert.equal(reads,2);
});
test('late subtitles, repeated quotes, and subsecond evidence keep their own source times',()=>{
 const text='WEBVTT\n\n00:00:01.250 --> 00:00:02.500\nIntro\n\n00:01:05.250 --> 00:01:05.400\n摄影\n\n00:01:08.250 --> 00:01:08.400\n摄影';
 const cues=videoCues(text);assert.deepEqual(cues.map(c=>c.time),[1.25,65.25,68.25]);
 const frames=selectHighlights(recorderSamples(),cues,'摄影');
 const late=frames.find(f=>f.caption?.text==='摄影');
 assert.ok(late&&late.time<=late.caption.time&&late.caption.time<late.time+.5);
 assert.equal(late.time,68);assert.equal(late.caption.time,68.25);
 assert.equal(videoCues(JSON.stringify({body:[{from:3,to:1,content:'invalid'}]})).length,0);
});
test('silent, static and one-frame clips preserve visual evidence without inventing an interest or a quotation',()=>{
 const samples=recorderSamples(),flat=samples.map(f=>({...f,rgb:samples[0].rgb}));
 const still=selectHighlights(flat,[],'爵士乐');
 assert.deepEqual(still.map(f=>f.time),[0,36,71.5]);
 assert.ok(still.every(f=>!f.caption&&!f.matches.length&&f.interestNote.includes('没有足够线索')));
 const silent=selectHighlights(samples,[],'摄影');
 assert.ok(silent.some(f=>f.time===58&&!f.caption&&f.interestNote.includes('关系还不确定')));
 const unrelated=selectHighlights(flat,[{time:36,end:38,text:'Please start here.'}],'art');
 assert.ok(unrelated.every(f=>!f.matches.length));
 const single=selectHighlights(flat.slice(0,1),[{time:50,end:52,text:'片外台词'}],'摄影');
 assert.equal(single.length,1);assert.equal(single[0].caption,undefined);
});
