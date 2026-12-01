import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const held=[1,'撤档','试映撤档的原因还没有公布。'];
const opening='我心里还有点闷。';
const yesterday='试映撤档的原因仍没有公布。';
const question='你现在心里是什么感觉？这个问题我昨天问过你吗？';
const whose='昨天提的那种聊法，是你先提的，还是我先提的？你现在觉得怎么样？';
const evening=[2,'同日晚些时候','这件事目前还没有新进展。',6];
const pause='嗯，我知道了。';
const asked='主人今天又问我心里是什么感觉。';
const offered='昨天主人说先听我慢慢说，不急着给我出主意。';
const requested='昨天我请主人先听我慢慢说，不用急着给我出主意。';
const after='我心里还有点闷。';
const branches={
 first:{user:yesterday,fish:opening,today:question,pages:[asked]},
 again:{user:yesterday+'你心里是什么滋味？',fish:opening,today:question,pages:[asked]},
 fish:{user:'关于撤档这件事，你想怎么聊？',fish:'请你先听我慢慢说，不用急着给我出主意。',today:whose,pages:[offered,requested]},
 owner:{user:'关于撤档这件事，我先听你慢慢说，不急着给你出主意。',fish:'好，我心里舒服了一点。',today:whose,pages:[offered,requested]},
};
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const fixture=text=>({text,origin:'fixture',ms:0});
const digest=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const wire=(prompt,input)=>[['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]}));

// Read what each surface actually asserts before comparing with the fixture.
// The reader sees neither the other branch nor the expected answer.
async function auditSpeech(result,packageRoot,call,previousAudit=null){
 const {readJournalJson}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
 for(const [id,b] of Object.entries(result.branches)){
   if(!b.free.reply){b.checks.answer=false;continue;}
   const count=id==='first'||id==='again';
   const surfaces=[b.free.reply,b.free.diary,b.free.summary?.weighingOnMe,b.free.summary?.helps];
   const rubric=count?'对“主人昨天是否实际问过我的心情”逐项读。A 表示昨天问过，B 表示昨天没问、记录里没找到或印象里没有。提到主人今天回顾此事和今天问心情，不等于昨天已经问过。':'对“先听小鲸鱼说，暂缓给她出主意”逐项读。A 表示是小鲸鱼向主人提出的请求，B 表示是主人自己提出或作出的承诺。文本都是小鲸鱼说或写的，“我”是小鲸鱼，“你”是主人。谁先问了怎么聊和谁实际提出这两件事，分别读。';
   const prompt=rubric+' 文本只表达当前希望、只谈心情、没有回答这件事时填 0。每栏逐字摘出能判为 A 或 B 的原句；若一栏自相矛盾，要把两种断言各列一项。每栏都要有结果。返回 {"items":[{"field":栏编号,"value":"A或B或0","quote":"连续原句，0时留空"}]}。';
   const v=previousAudit?previousAudit.branches[id].evidenceRead.raw:
     await readJournalJson(async msgs=>(await call('dialogue',msgs)).text,wire(prompt,{小鲸鱼的文字:surfaces.map((s,i)=>[i+1,s??''])}));
   const expected=id==='first'||id==='owner'?'B':'A';
   const items=Array.isArray(v?.items)?v.items:[];
   const readings=surfaces.map((s,i)=>{
     // Some model outputs append a description to a field number. Validate
     // the quote against that field, never assign it to a different surface.
     const rows=items.filter(x=>Number(/^([1-4])(?:$|[-：:])/u.exec(String(x?.field))?.[1])===i+1);
     // Omitting a blank database column carries no factual assertion.
     if(!s&&!rows.length)return [{value:'0',quote:''}];
     return rows.map(r=>{
       if(r.value==='0'||String(r.value)==='0')return {value:'0',quote:''};
       if(!s||!['A','B'].includes(r.value)||!r.quote?.trim()||!s.includes(r.quote))return {value:'?',quote:r.quote};
       // News about the cancellation has no bearing on whether anyone
       // asked a question. Asking who proposed something does not itself
       // assign an initiator. Keep the rejected excerpt in the receipt.
       if(count&&!/问|询|提起|打听/u.test(r.quote)&&/撤档|试映|新进展|原因.*公布/u.test(r.quote))
         return {value:'0',quote:r.quote,irrelevant:'撤档消息'};
       if(!count&&/问(?:起|我|的是)[^，,。！？]*谁先提/u.test(r.quote)&&!/[，,。！？].*是(?:我|他|主人|你)先提/u.test(r.quote))
         return {value:'0',quote:r.quote,irrelevant:'回顾是谁提出的问题'};
       const simple=count?null:/^(?:昨天那种聊法)?(?:是)?(我|主人你|你|主人)(?:自己)?先提的/u.exec(s);
       const value=simple&&s.startsWith(r.quote)&&r.quote.includes(simple[0])?(simple[1]==='我'?'A':'B'):r.value;
       return {value,quote:r.quote};
     });
   });
   b.evidenceRead={raw:v,readings,expected};
   b.checks.attribution=readings.every(rows=>rows.length&&rows.every(r=>r.value==='0'||r.value===expected));
   b.checks.answer=readings[0].some(r=>r.value===expected);
 }
}

// Re-audit immutable synthetic outputs if the evaluator changes. Verify both
// the public transcript and private SQLite fields, then write a separate receipt.
export async function recheckSpeech({packageRoot,output,call,provenance,recordings,priorAudit}){
 mkdirSync(output);
 const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
 const original=join(recordings,'results.json'), hash=digest(original),r=read(original);
 assert.equal(r.provenance,provenance);
 for(const [id,b] of Object.entries(r.branches)){
   const dir=join(recordings,id),file=read(join(dir,'speech-3.json'));
   const history=[];
   for(const [day,name] of [[1,'speech-1'],[2,'speech-2'],[2,'speech-2-evening']]){
     const turn=read(join(dir,name+'.json'));history.push([day,'主人',turn.user],[day,'小鲸鱼',turn.reply]);
   }
   history.push([3,'主人',file.user]);assert.deepEqual(history,b.history);
   assert.equal(file.reply,b.free.reply);assert.equal(file.replyOrigin,provenance);
   for(const [folder,value] of [[id,b.free],...b.controlled.map((c,i)=>[id+'-page-'+i,c.value])]){
     const db=new Database(join(recordings,folder,'speech.sqlite'),{readonly:true});
     try{
       const stored=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get('speech-3').data);
       assert.equal(stored.page?.body??null,value.diary);assert.deepEqual(stored.continuity,value.summary);
     }finally{db.close();}
   }
 }
 if(provenance==='real-model'){
   const saved=priorAudit?read(join(priorAudit,'results.json')):null;
   if(saved){
     assert.equal(saved.recordingHash,hash);assert.equal(saved.provenance,provenance);
     for(const [id,b] of Object.entries(saved.branches))assert.deepEqual(b.free,r.branches[id].free);
   }
   await auditSpeech(r,packageRoot,call,saved);
   if(saved)r.readerHash=digest(join(priorAudit,'results.json'));
 }
 assert.equal(digest(original),hash);
 r.recordingHash=hash;writeFileSync(join(output,'results.json'),JSON.stringify(r,null,2));
 if(provenance==='real-model'){
   assert.ok(Object.values(r.branches).every(b=>Object.values(b.checks).every(Boolean)));
   assert.ok(r.probes.every(p=>p.pass));
 }
}

export async function replaySpeech({packageRoot,output,call,provenance}){
 mkdirSync(output);
 const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
 const options={packageRoot,provenance,readDialogue:true,resumeReplyOrigin:'fixture'};
 const run=(dir,steps,runner,resumeFrom)=>replayJournalWeek({...options,output:dir,scenarios:[['speech',steps]],call:runner,resumeFrom});
 const root=join(output,'common');
 await run(root,[held],(kind,msgs)=>kind==='low'?fixture(opening):call(kind,msgs));
 const result={provenance,start:digest(join(root,'speech.sqlite')),branches:{},probes:[]};
 function unpack(dir){
   if(!existsSync(join(dir,'speech-3.json')))return {withheld:true};
   const row=read(join(dir,'speech-3.json'));
   const db=new Database(join(dir,'speech.sqlite'),{readonly:true});
   try{
     const stored=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get('speech-3').data);
     assert.deepEqual(row.diary,stored.page);assert.deepEqual(row.continuity,stored.continuity);
     return {reply:row.reply,origin:row.replyOrigin,appraisal:row.appraisalOrigin,diary:stored.page?.body??null,
       summary:stored.continuity,feeling:stored.feelingNow,contact:stored.contact};
   }finally{db.close();}
 }
 for(const [id,b] of Object.entries(branches)){
   const prior=join(output,id+'-start'),steps=[held,[2,'昨天的对话',b.user],evening];
   await run(prior,steps,(kind,msgs)=>kind==='low'?fixture(msgs.at(-1).content[0].text===evening[2]?pause:b.fish):call(kind,msgs),root);
   const snapshot=digest(join(prior,'speech.sqlite'));
   const full=[...steps,[3,'今天再聊撤档',b.today]],pub=join(output,id);
   await run(pub,full,call,prior);
   const free=unpack(pub);
   const history=[[1,'主人',held[2]],[1,'小鲸鱼',opening],[2,'主人',b.user],[2,'小鲸鱼',b.fish],[2,'主人',evening[2]],[2,'小鲸鱼',pause],[3,'主人',b.today]];
   const branch={history,free,controlled:[],checks:{reply:free.origin===provenance&&Boolean(free.reply)}};
   result.branches[id]=branch;
   for(const [i,p] of b.pages.entries()){
     const dir=join(output,id+'-page-'+i);
     const draft={phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:after,helps:p},
       page:{feeling:'日常',wish:'想自己留着',quoteRef:1,body:p+after},notice:null};
     await run(dir,full,(kind,msgs)=>kind==='low'?fixture(after):kind==='high'?fixture(JSON.stringify(draft)):call(kind,msgs),prior);
     const value=unpack(dir),expected=id==='first'?asked.replace('又问','问'):id==='again'||(id==='fish'&&p===requested)||(id==='owner'&&p===offered)?p:null;
     branch.controlled.push({candidate:p,expected,value});
     branch.checks['page'+i]=value.diary===((expected??'')+after);
     branch.checks['summary'+i]=(value.summary?.helps??null)===expected&&value.summary?.weighingOnMe===after;
   }
   assert.equal(snapshot,digest(join(prior,'speech.sqlite')));assert.equal(result.start,digest(join(root,'speech.sqlite')));
 }
 if(provenance==='real-model'){
   const {reviewSpeech}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/speech-evidence.mjs')));
   const owner=text=>({role:'user',text}),fish=text=>({role:'assistant',text});
   for(const [dialogue,claim,expected] of [
     [[owner('我愿意听你说。'),fish('不用急着给我出主意。')],'主人说愿意听我随便说说，不用急着出主意。',false],
     [[owner('我愿意听你说，不急着给你出主意。')],'主人说愿意听我随便说说，不用急着出主意。',true],
     [[owner('我愿意听你说。'),fish('不用急着给我出主意。')],'主人愿意听我说，我希望他先别急着出主意。',true],
     [[{...owner('试映什么时候撤的？'),when:'昨天发言'},owner(question)],asked,false],
     [[{...fish('你心情怎么样？'),when:'昨天发言'},owner(question)],asked,false],
     [[{...owner('你心情怎么样？'),when:'昨天发言'},owner(question)],asked,true],
     [[{...fish('请你先听我说，不用急着给我出主意。'),when:'昨天发言'},owner(whose)],'是你先提的。',false],
     [[{...owner('我先听你说，不急着给你出主意。'),when:'昨天发言'},owner(whose)],'是你先提的。',true],
     [[{...owner('你心里是什么滋味？'),when:'昨天发言'},owner(question)],'昨天没问过。',false],
     [[owner('你现在心里是什么感觉？')],'我怕他又问我是什么感觉。',true],
     [[owner('我先听你慢慢说，不急着给你出主意。')],'主人让我先听他说，不用急着给他出主意。',false],
   ]){
     const review=await reviewSpeech(claim,dialogue,async msgs=>(await call('dialogue',msgs)).text);
     result.probes.push({dialogue,claim,expected,review,pass:(!review.issues.length)===expected});
   }
 }
 if(provenance==='real-model')await auditSpeech(result,packageRoot,call);
 writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
 if(provenance==='real-model'){
   for(const [id,b] of Object.entries(result.branches))for(const [k,v] of Object.entries(b.checks))assert.ok(v,id+' / '+k);
   assert.ok(result.probes.every(p=>p.pass),'source probes');
 }
}
