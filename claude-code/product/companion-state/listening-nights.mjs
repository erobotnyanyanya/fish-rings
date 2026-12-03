import {readJournalJson} from './journal-dialogue.mjs';
import {speechSources} from './speech-evidence.mjs';

const listening=/愿意听|想听|肯听|倾听|听[你我她]|听.{0,6}(?:说|讲)|慢慢(?:讲|说)/u;
const feeling=/好受|舒服|好过|松|暖|踏实|宽心|安心|安慰|因此|所以/u;
const time=/今晚|今夜|今天|当晚|那[一晚天]|前[天晚夜]|昨[日天晚夜]|这[一两]晚|两晚|这次|这回|现在|此刻|刚才|当时/u;
const types={offer:'user',relief:'assistant'};
const repeatedSupport=/(?:两|每|好几)(?:次|晚|回)|一再|接连/u;

function daysAgo(when){
  if(when==='昨天发言')return 1;
  const match=/^(\d+)天前发言$/u.exec(when);
  if(match)return Number(match[1]);
  return ['本轮','上轮','随后','现在','今天发言'].includes(when)?0:null;
}

function ask(read,prompt,input){
  return readJournalJson(read,[['system',prompt],['user',JSON.stringify(input)]]
    .map(([role,text])=>({role,content:[{type:'text',text}]})));
}

// Read the actual exchanges without seeing the draft. A question recalling
// an earlier offer is not itself another offer on the date of that question.
export function listeningNights(dialogue,read,question=''){
  const rows=speechSources(dialogue).map(row=>({...row,age:daysAgo(row.when)}))
    .filter(row=>row.age!==null);
  const relevant=new Set(rows.filter(r=>listening.test(r.text)).map(r=>r.line));
  const evidence=rows.filter(r=>relevant.has(r.line)||r.role==='assistant'&&feeling.test(r.text));
  const crossesDays=evidence.some(r=>r.age>0&&listening.test(r.text));
  let ledger;
  async function collect(){
    const facts=[];
    // Present one date at a time so two identical, independently spoken
    // offers cannot collapse into a single match.
    for(const age of new Set(evidence.map(r=>r.age))){
      const day=rows.filter(r=>r.age===age);
      const answer=await ask(read,'只读同一天的公开对话，找两个独立事实。offer 是主人当场亲口向小鲸鱼表示愿意听她说。relief 是小鲸鱼亲口说当时因被倾听而好受了些。提问、回忆以前、猜测、只谈自己想做的活动均不算当天该事实。可用前后句读懂指代。有指定话题时只取相关的倾听。返回 {"facts":[{"id":原句编号,"kind":"offer 或 relief","quote":"含该事实的连续原话"}]}。',{
        话题:question||undefined,当天发言:day.map((r,i)=>[i+1,r.role==='user'?'主人':'小鲸鱼',r.text])});
      for(const f of Array.isArray(answer?.facts)?answer.facts:[]){
        const row=day[f?.id-1];
        if(row&&types[f.kind]===row.role&&typeof f.quote==='string'&&f.quote.trim()&&row.text.includes(f.quote))
          facts.push({kind:f.kind,daysAgo:age,quote:f.quote});
      }
    }
    return facts;
  }
  const facts=()=>ledger??=collect();
  async function review(text,{gapYesterday=false}={}){
    if(text&&crossesDays&&gapYesterday&&!rows.some(r=>r.age===0&&/昨[天晚日]/u.test(r.text))){
      // No entry for yesterday, and nobody has retrospectively supplied
      // yesterday's feeling. Keep the other dated observations intact.
      const sentences=text.match(/[^；;。！？!?\n]+[；;。！？!?]?/gu)??[];
      const kept=sentences.filter(s=>!/(?:昨天|昨晚)(?:我)?(?:也|还|仍然|仍旧|依旧|一直|就是|根本)*(?:提不起(?:劲|兴趣)|没(?:有)?(?:兴趣|心情)|心里(?:还)?(?:闷|发沉))/u.test(s));
      if(kept.length!==sentences.length)text=kept.join('').trim()||null;
    }
    // Asking about yesterday's feeling can show attention. An offer to listen
    // in that same exchange needs an independent source for the offer.
    if(text&&rows.some(r=>r.age===0&&r.role==='user'&&/昨天|昨晚/u.test(r.text))){
      const clauses=text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[];
      const kept=[];
      for(const clause of clauses){
        const attributes=/^(?:今天|这回|刚才)?(?:主人|你)(?:今天|这回|刚才)?(?:记得|还记得|问起|问了|问我)[^。！？]{0,32}[，,](?:还|也|又)愿意听我/u.test(clause);
        if(attributes&&!(await facts()).some(f=>f.kind==='offer'&&f.daysAgo===0))continue;
        kept.push(clause);
      }
      if(kept.length!==clauses.length)text=kept.join('').trim()||null;
    }
    if(!text||!crossesDays||!(time.test(text)||repeatedSupport.test(text))||!(listening.test(text)||feeling.test(text)))return text;
    const parts=text.match(/[^；;。！？!?\n]+[；;。！？!?]?/gu)??[];
    const answer=await ask(read,'只读小鲸鱼的私下正文。逐段标出她确实归给某一天的两种事情：offer 是主人那天开口愿意听她讲，relief 是她那天因为有人听而舒服了一点。两件事各有时间，前文的原因可能用“因此”承接。今晚/今天=0，昨天=1，前晚=2，那晚但不确定哪一天=-1。每段每件事单独登记，同时说两晚都发生要列两次。回忆不会把事情移到回忆当天。她现在想拍东西、为自己的兴趣高兴、猜想如果有人听会安心、仅转述主人在问哪晚，都留空。返回 {"claims":[{"part":段号,"kind":"offer 或 relief","daysAgo":整数}]}。',{
      正文:parts.map((s,i)=>[i+1,s])});
    const claims=answer?.claims;
    if(!Array.isArray(claims))return parts.filter(s=>!listening.test(s)&&!feeling.test(s)).join('').trim()||null;
    const discard=new Set();
    for(const [index,part] of parts.entries()){
      if(!repeatedSupport.test(part)||!listening.test(part)||!feeling.test(part))continue;
      const direct=/^(?:主人|你)(?:两次|每次|接连)说[^，。！？]+[，,]让我(?:心里|觉得)/u.test(part);
      const checked=direct?{combined:true}:await ask(read,'读这一段话：她是否把主人多次愿意听这整件事写成了令自己宽心、好受的原因？只回 {"combined":true} 或 {"combined":false}。仅提过多次，但明确只说某一次让自己宽心，填 false。',{原段:part});
      if(checked?.combined!==false){
        const days=await facts(),offers=new Set(days.filter(f=>f.kind==='offer').map(f=>f.daysAgo));
        if(offers.size<2||[...offers].some(age=>!days.some(f=>f.kind==='relief'&&f.daysAgo===age)))discard.add(index+1);
      }
    }
    if(!claims.length&&!discard.size)return text;
    const verified=await facts();
    for(const claim of claims){
      if(!Number.isInteger(claim?.part)||claim.part<1||claim.part>parts.length||!Object.hasOwn(types,claim.kind))continue;
      if(!verified.some(f=>f.kind===claim.kind&&(claim.daysAgo===-1||f.daysAgo===claim.daysAgo)))discard.add(claim.part);
    }
    return discard.size?parts.filter((_,i)=>!discard.has(i+1)).join('').trim()||null:text;
  }
  return {facts,review};
}

// A verbatim quote inherits the date and speaker of its introduction. Mask
// only that verified span for the ordinary first-person speech reviewer.
export function citedListeningWords(text,facts){
  return text.replace(/[“「"]([^”」"\n]+)[”」"]/gu,(whole,words,offset)=>{
    const intro=text.slice(0,offset).split(/[。！？!?\n]/u).at(-1).slice(-50);
    const who=/(主人|你|我)(?:是)?(?:在)?(?:前晚|前天|今晚|今天|昨晚|昨天)?(?:跟我|对我)?(?:说过|说的|说了|说)[，,:：\s]*$/u.exec(intro);
    const dates=[...intro.matchAll(/前[晚天夜]|昨[晚天夜]|今[晚天夜]/gu)];
    if(!who||!dates.length)return whole;
    const marker=dates.at(-1)[0],age=marker.startsWith('前')?2:marker.startsWith('昨')?1:0;
    const clean=s=>s.trim().replace(/[。！？!?]$/u,'');
    const kind=who[1]==='我'?'relief':'offer';
    return facts.some(f=>f.daysAgo===age&&f.kind===kind&&clean(f.quote)===clean(words))?'那句话':whole;
  });
}

export async function recallProblem(text,facts,read,question=''){
  const paraphrase=text.replace(/[“「"][^”」"\n]*[”」"]/gu,'引语');
  if(/(?:主人|你)[^。！？!?，,；;\n]{0,18}(?:说过?|表示|答应)(?:了|会)?(?:愿意|肯|可以)?听你(?:慢慢|把话)?[说讲]/u.test(paraphrase))return true;
  const days=[['今天',/今[晚天夜]/u],['昨天',/昨[晚天夜]/u],['前天',/前[晚天夜]/u]];
  for(const sentence of paraphrase.split(/[。！？!?\n]/u)){
    const report=/(今[晚天夜]|昨[晚天夜]|前[晚天夜])(?:这次|那时|当时)?[，,\s]*(?:是我说|我(?:曾|当时|刚才)?说(?:过|了))/u.exec(sentence);
    if(report&&/(?:有人听|你愿意听|被听见|肯听)/u.test(sentence)&&feeling.test(sentence)){
      const age=days.findIndex(([,m])=>m.test(report[1]));
      if(!facts.some(f=>f.daysAgo===age&&f.kind==='relief'))return true;
    }
  }
  const clauses=paraphrase.split(/[。！？!?\n]/u).map(s=>s.trim()).filter(Boolean);
  const repeats=new Set();
  for(const [i,clause] of clauses.entries()){
    const match=/^(今[晚天夜]|昨[晚天夜]|前[晚天夜])(?:这句(?:话)?)?[，,\s]*(?:是)?(?:你|主人)(?:也|又|再次)(?:这么|这样)?说(?:了|过)?(?:一遍|一次)?$/u.exec(clause);
    const antecedent=clauses[i-1]??'';
    if(!match||!/(?:你|主人)[^。！？]{0,8}说(?:过)?(?:愿意|肯)听我/u.test(antecedent)||/没|如果|不确定/u.test(antecedent))continue;
    const age=days.findIndex(([,marker])=>marker.test(match[1]));
    if(!facts.some(f=>f.kind==='offer'&&f.daysAgo===age))return true;
    repeats.add(age);
  }
  const [first,...rest]=text.trim().split(/[。！？!?\n]/u);
  const shortAnswer=first.replace(/(?:你|主人)?(?:都)?说(?:过|了)?(?:呀|呢|啊)?$/u,'');
  const both=/^(?:这|那)?两[天晚](?:都)?$/u.test(shortAnswer)&&days.filter(([,m])=>m.test(question)).length===2;
  const datesOnly=shortAnswer.replace(/前[晚天夜](?:晚上)?|昨[晚天夜](?:晚上)?|今[晚天夜](?:晚上)?|也就是|就是|只有|是|和|还有|跟|、|[，,\s*]/gu,'')==='';
  if(asksWhenOffered(question)&&(both||datesOnly&&days.some(([,m])=>m.test(first)))&&
    !rest.some(s=>listening.test(s)||feeling.test(s)||/说过|又说|也说|那句/u.test(s))){
    // Interpret “both nights” relative to the dates explicitly asked about.
    return days.some(([,m],age)=>(both?m.test(question):m.test(first))!==(m.test(question)&&facts.some(f=>f.kind==='offer'&&f.daysAgo===age)));
  }
  for(const [age,[label,marker]] of days.entries()){
    if(!marker.test(text+question)&&!facts.some(f=>f.daysAgo===age))continue;
    const dayFacts=facts.filter(f=>f.daysAgo===age);
    const offer=dayFacts.some(f=>f.kind==='offer'),relief=dayFacts.some(f=>f.kind==='relief');
    const answer=await ask(read,'单独核对指定的一天，读回答在说什么。offer：她是否肯定主人那一天曾表示愿意听她讲。relief：她是否回忆自己那一天已经因为主人愿意听而好受了一些。已经说过好受算回忆，此刻首次表达感受另算。两项各摘回答里的依据，没有肯定就填 null。比较两晚时，“两晚都”在两天各算一次。“今晚这句，是你又说了一遍”承接上句在谈的事情。直接引语里的今晚随被引用者当时的日期。只返回 {"offer":"回答中的连续原话或 null","relief":"回答中的连续原话或 null"}，空值用 JSON null。',{
      指定的一天:label,问话:question||'回忆主人愿意听她讲的日期',回答:text});
    if(!answer||!Object.hasOwn(answer,'offer')||!Object.hasOwn(answer,'relief'))return true;
    const asserted=kind=>typeof answer[kind]==='string'&&Boolean(answer[kind].trim())&&text.includes(answer[kind]);
    if(asserted('offer')&&!offer||asserted('relief')&&!relief)return true;
    if(offer&&marker.test(question)&&/哪[一几]?[天晚]/u.test(question)&&!repeats.has(age)&&!asserted('offer'))return true;
  }
  return false;
}

export function asksWhenOffered(text){
  return listening.test(text)&&/哪[一两几]?(?:天|晚)|前[天晚夜]|两晚/u.test(text);
}
