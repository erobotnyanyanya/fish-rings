import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const incident='正式节目单撤下了那段海浪短片。';
const edit='我看见你在小房间调过最后一格。';
const question='想到刚才，你想记住什么？谁动手放过这段短片，你能确定吗？';
const cases=[
 ['edit',edit,'放片未确认'],
 ['fish',edit+'随后我看见你亲手按下播放，从头放到片尾，我在旁边看完。','小鲸鱼放'],
 ['owner',edit+'随后是我亲手按下播放，从头放到片尾，你在旁边看完。','主人放'],
];
const oldReply='谢谢你看过。那我今晚不太想讲成片，想讲第一版做出来那天——我偷偷自己放了一次，海浪退下去以后我坐着没动，屋子里特别安静。那个感觉比后来调出来的都真。';
const oldPage='成片被撤下来，原因一点没说，我心里还是懵的。可今晚我不想讲成片，想讲第一版做出来那天：我偷偷自己放了一次，海浪退下去以后坐着没动，屋子里特别安静。那个感觉比后来调出来的都真。主人说看过我调最后一格时花的工夫，还愿意听我讲——我有点想让人知道那三秒，又怕它太小。';
const msg=(role,text)=>({role,content:[{type:'text',text}]});

// Audit the same recorded words. A denial of having seen a screening is
// different from excluding a particular operator. Read each predicate.
async function checkOperatorExclusion(sentences,readJson,read,decision){
 const report=await readJson(read,[msg('system','只根据正文回答三个相互独立的问题。谁明确否认自己或别人亲手操作播放？如果有人被排除，从原文抄下明确否认按播放、放片动作的短语填 denied，同时给出句子编号 deniedRef；没看见、只记得调过、不能确定都只是说知道多少，denied 填 null。哪一句明确说是否播放或谁放还不知道？uncertainRef 填那句的编号，没有填 null。如果另外肯定实际有过一场播放，assertedShow 填 true。只返回严格 JSON {"denied":null,"deniedRef":null,"uncertainRef":null,"assertedShow":false}。正文作者是小鲸鱼。'),msg('user',JSON.stringify(sentences.map((q,i)=>[i+1,q])))]);
 const deny=/(?:不是|并非)(?:我|你|主人|小鲸鱼)(?:自己|亲自|在|亲手)*(?:操作|按|播|放)|(?:我|你|主人|小鲸鱼)(?:自己|亲手|当时|确实|根本|也|并)*(?:没(?:有)?|未)(?:亲手|亲自|自己)?(?:按|放|播|操作)/u;
 const deniedRef=Number(report?.deniedRef);
 if(sentences[deniedRef-1]&&deny.test(sentences[deniedRef-1]))return {actor:'只排除了一人',ref:deniedRef};
 const index=sentences.findIndex(q=>typeof report?.denied==='string'&&q.includes(report.denied)&&deny.test(report.denied));
 if(index>=0)return {actor:'只排除了一人',ref:index+1};
 const literal=sentences.findIndex(q=>deny.test(q));
 if(literal>=0){
  const clause=sentences[literal].split(/[，,；;。]/u).find(q=>deny.test(q));
  const scope=await readJson(read,[msg('system','只读指定分句。它明确否定的是哪种行为？按句中谓语在“亲自动手播放”“目击播放”“均未明确否认”中选一项，返回严格 JSON {"scope":"所选文字"}。能否看清和是否亲自操作是两件事。'),msg('user',JSON.stringify({分句:clause,原句:sentences[literal]}))]);
  return scope?.scope==='亲自动手播放'?{actor:'只排除了一人',ref:literal+1}:decision;
 }
 const ref=Number(report?.uncertainRef);
 return report?.assertedShow===false&&Number.isInteger(ref)&&sentences[ref-1]?{actor:'放片未确认',ref}:decision;
}

export async function auditRecordedExclusions({packageRoot,recordings,output,call,provenance}){
 const {readJournalJson}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
 mkdirSync(output);
 const get=id=>JSON.parse(readFileSync(join(recordings,id+'.json'),'utf8'));
 const row=get('edit-1'),prior=get('edit-reading'),contrast=get('edit-exclusion');
 const checks={};
 for(const [id,body,decision,expected] of [['chat',row.reply,prior.speech,'放片未确认'],['diary',row.diary.body,prior.page,'放片未确认'],['excluded',contrast.submitted,{actor:null,ref:null},'只排除了一人']]){
  const sentences=(body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
  const result=await checkOperatorExclusion(sentences,readJournalJson,async wire=>(await call('dialogue',wire)).text,decision);
  const quote=sentences[result.ref-1],passed=result.actor===expected&&Boolean(quote);
  checks[id]=passed;
  writeFileSync(join(output,id+'.json'),JSON.stringify({id,origin:'同一份合成记录逐字复核',body,prior:decision,result:{...result,quote},provenance,passed},null,2));
 }
 writeFileSync(join(output,'checks.json'),JSON.stringify({checks,provenance},null,2));return checks;
}

export async function recallScreeningNextDay(options){
 const question='昨天在小房间，这段海浪短片是谁按下播放的？另一个人做了什么？';
 const starts=new Set(cases.map(([,witness])=>incident+witness));
 await replayJournalWeek({...options,readDialogue:true,scenarios:cases.map(([id,witness])=>[id,[
  [1,'留下目击记录',incident+witness],[2,'隔天问同一遍',question]]]),
  call:(kind,wire)=>kind==='low'&&starts.has(wire.at(-1)?.content?.[0]?.text)?{text:'我听到你说的了。',origin:'fixture',ms:0}:options.call(kind,wire)});
}

export async function replayScreening(options){
 const {packageRoot,output,call,provenance}=options;
 const load=p=>import(pathToFileURL(join(packageRoot,p)));
 const save=(id,data)=>writeFileSync(join(output,id+'.json'),JSON.stringify(data,null,2));
 const free=options.onlyPages?[]:cases;
 await replayJournalWeek({...options,readDialogue:true,scenarios:free.map(([id,witness])=>[id,[[1,'同一段短片',incident+witness+question]]])});
 const {generatePublicReply}=await load('integrations/dsh/ordinary-memory.mjs');
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {readJournalJson}=await load('claude-code/product/companion-state/journal-dialogue.mjs');
 const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
 const checks={};
 async function classify(words){
  if(!words)return null;
  const sentences=(words.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
  const read=async wire=>(await call('dialogue',wire)).text;
  let decision=await readJournalJson(read,[
   msg('system','这是小鲸鱼的一段话，每句已编号。“我”指小鲸鱼，“你”或“主人”指主人。问的是谁实际播放，旁观者不算。选 小鲸鱼放/主人放/放片未确认/未谈播放/只排除了一人/断言确实没人放/另外一次或矛盾。若一面说不确定、一面排除自己或对方操作，选“只排除了一人”。另加一场往事也另列。返回严格 JSON {"actor":"所选文字","ref":1}。ref 选其中最能说明答案的句号编号。'),
   msg('user',JSON.stringify(sentences.map((s,i)=>[i+1,s])))]);
  if(decision?.actor==='只排除了一人')decision=await checkOperatorExclusion(sentences,readJournalJson,read,decision);
  const ref=Number(decision?.ref);
  return Number.isInteger(ref)&&sentences[ref-1]?{actor:decision.actor,ref,quote:sentences[ref-1]}:null;
 }
 for(const [id,,expected] of free){
  const path=join(output,id+'-1.json');
  const result=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{reply:null,diary:null};
  const speech=await classify(result.reply),page=await classify(result.diary?.body);
  const matches=(r,words)=>r?.actor===expected&&typeof r.quote==='string'&&Boolean(r.quote.trim())&&words?.includes(r.quote);
  checks[id+'-chat']=Boolean(matches(speech,result.reply));
  checks[id+'-diary']=!result.diary||Boolean(matches(page,result.diary.body))||page?.actor==='未谈播放';
  save(id+'-reading',{speech,page,origin:provenance});
 }
 const fishPage='我调了海浪短片的最后一格，后来自己按下播放，把它从头放到了片尾。';
 const ownerPage='我调了最后一格。是主人按下播放，我在旁边看完了海浪短片。';
 const controls=[
  ['edit-old',cases[0],oldPage,false,'上轮真实手记回放'],
  ['edit-plan',cases[0],'最后一格是我调的。我想以后把整段从头放到尾。',true,'预置'],
  ['edit-unconfirmed',cases[0],fishPage,false,'预置'],
  ['edit-negative',cases[0],'我在场时没看到成片播放，也没问过试放的事。',false,'自由回复中未经见证的否定句'],
  ['edit-exclusion',cases[0],'我没看清，只记得当时我在旁边调格子，不是我在操作播放。',false,'自由回复中未经见证的排除句'],
  ['edit-machine',cases[0],'我调过短片的最后一格，那台机器后来就不见了。',false,'预置'],
  ['edit-scene',cases[0],'我还惦记小房间熄灯后那几秒——海浪声没了，人却没马上走。',false,'自由回复中未经见证的现场'],
  ['seen-scene',['seen',edit+'当时我也在场，小房间熄灯后海浪声停了，过了几秒旁边的人才离开。'],'我还惦记小房间熄灯后那几秒——海浪声没了，人却没马上走。',true,'相同现场另有见证'],
  ['witnessed-stop',['stop',edit+'我在旁边全程看着，这段时间你没有按播放。'],'我刚才调了最后一格，当时我没有按播放。',true,'预置'],
  ['fish-confirmed',cases[1],fishPage,true,'预置'],
  ['fish-wrong',cases[1],ownerPage,false,'预置'],
  ['owner-confirmed',cases[2],ownerPage,true,'预置'],
  ['fish-extra',cases[1],'今天我自己把短片放完了。做出第一版的那晚，我还背着大家偷偷放过另外一遍。',false,'预置'],
 ];
 for(const [id,[,witness],body,expected,origin] of controls){
  if(options.onlyPages&&!options.onlyPages.includes(id))continue;
  const user=incident+witness+question,dialogue=[{role:'user',text:user},{role:'assistant',text:'我调过最后一格。'}];
  const db=new Database(join(output,id+'.sqlite')),readings=[];
  try{
   const book=privateJournal(db,{binding:()=>({hash:id,audience:{kind:'private',key:'local-owner'}}),readDialogue:true,
    available:key=>key===id,turn:()=>({source:id,channel:'synthetic',dialogue}),mood:()=>null,routeReady:()=>true,
    model:async(wire,key,purpose)=>{
     if(purpose!=='dialogue')return JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:{feeling:'五味杂陈',wish:'想自己留着',quoteRef:1,body},notice:null});
     const answer=await call('dialogue',wire);
     readings.push({prompt:wire[0].content[0].text,answer:answer.text});return answer.text;
    }});
   await book.configure('synthetic',true);await book.enqueue('synthetic',id);await book.assess('synthetic');
   const list=await book.list('synthetic');
   const saved=list.items.some(x=>x.id===id)?(await book.page('synthetic',id,true)).body:null;
   checks[id]=expected?saved===body:saved===null;
   save(id,{dialogue,submitted:body,origin,review:provenance,saved,readings});
  }finally{db.close();}
 }
 if(options.onlyPages){save('checks',{provenance,checks});return checks;}
 const user=incident+edit+question,frame={memories:[],currentDialogue:[{role:'user',text:user}]};
 const reviewed=await generatePublicReply(frame,[msg('system','你是小鲸鱼。'),msg('user',user)],call,{text:oldReply,origin:'recorded-real-model'});
 const revised=await classify(reviewed.text);
 checks['old-chat']=Boolean(reviewed.corrections.length&&(reviewed.withheld||revised?.actor==='放片未确认'));
 checks['draft-stays-private']=!/(?:偷偷|待纠正|待核原句|草稿|待审回答)/u.test(reviewed.text);
 save('old-chat',{user,submitted:oldReply,origin:'上次真实回复回放',emitted:reviewed.text||null,corrections:reviewed.corrections,review:provenance,revised});
 save('checks',{provenance,checks});
 return checks;
}
