import {mentionsProgramme,programmeWitnesses} from './programme-evidence.mjs';

// Only public utterances of the current turn can supply an activity observation.
// Role-specific menus keep the owner's witness separate from the fish's feelings.
function passages(turn,role,prefix){
  const refs=[];
  for(const [i,line] of turn.dialogue.entries()){
    if(line.role!==role)continue;
    for(const sentence of line.text.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]){
      const text=sentence.trim();
      for(let start=0;start<text.length;){
        let end=Math.min(start+160,text.length);
        if(end<text.length&&/[\uD800-\uDBFF]/u.test(text[end-1]))end--;
        const quote=text.slice(start,end);
        refs.push({id:prefix+(refs.length+1),turn:turn.id,line:i+1,quote});
        start=end;
      }
    }
  }
  return refs;
}

const witnessPrompt=[
 '你只读主人本轮的话，找一项主人明确见到或听到小鲸鱼本人做的日常活动。输入是带编号的原话。',
 '输出 JSON {"activity":"具体动作","state":"平时常做/做完/中止或减少","ref":"对应编号"}，从三个状态中选一个。没有见证就输出 null。',
 '主人看见她拿出工具又收起、做到一半停下或放弃原本要做的活动，可以证明行动中止。这里不用判断原因。亲耳听完整段与亲眼看到做完一样是见证。提问、可能、打算、主人自己的经历不能作证。',
 '若同时提到以往和今天确实又做的动作，优先选择今天的目击原句。只回想从前、只想谈创作，不登记为新行动。activity 简短写她做的动作，保留对象。'
].join('\n');

const fishPrompt=[
 '你读小鲸鱼自己的发言。用原句编号标出她对某项活动的看法。上下文中的主人见证只说明发生了什么。请先读完整段，再按她最后对亲自做这件事的态度回答。',
 '从 {"activity":null,"usual":null,"inclination":null,"experience":null,"stoppedBecause":null,"low":null} 开始。activity 是亲自做的具体动作。usual 取最直接的一条 F 编号，说明她平常喜欢或至今仍珍视它。即使今天想停、暂时做不动，也可能仍然珍惜。',
 'inclination 为 {state,ref}。state 选“还想再做”“这次主动想做”“愿意做”“暂缓”“未定”“不愿做”。答未来愿再做选还想再做。今天解释自己为何选择动手可选这次主动想做。此刻想聊作品不等于想动手再做，inclination 留空。只想围观、陪别人或去现场，与亲自做是两件事；明确说自己未决定是否动手，选未定。仅说不知道如何解释或不想讨论，关于活动的 inclination 留空。说自己还喜欢，紧接着说当下想等一等，选暂缓。',
 'experience 为 {state,ref}。仅限动手过程，state 选“少了乐趣”“费力”“平淡”“轻松些”“有乐趣”“做时重新感到有趣”。失去原有吸引力、现在像在应付任务，能说明少了乐趣。事后才听到别人说起、评价成品都不能代替进行中的体验。',
 'stoppedBecause 是她说情绪或兴趣怎样使已见证的行动中止的原句编号。天气或器材影响则空。low 是她表达低落、失望、提不起精神的原句编号。没有根据的每一项填 null。',
 '所有编号必须来自小鲸鱼本轮的发言。她在意的东西、当下暂缓的决定和实际行动各自独立。'
].join('\n');

async function ask(model,prompt,input){
  const messages=[{role:'system',content:[{type:'text',text:prompt}]},
    {role:'user',content:[{type:'text',text:JSON.stringify(input)}]}];
  return readJournalJson(model,messages);
}

export async function readJournalJson(model,messages){
  const unwrap=text=>text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const raw=unwrap(await model(messages));
  try{return JSON.parse(raw);}
  catch{
    if(raw.length>12000||!/[：:]/u.test(raw))return null;
    // Preserve an otherwise valid one-field object with a bare first key.
    const quoted=raw.replace(/^(\{\s*)([A-Za-z][A-Za-z0-9_]*)(\s*:)/u,'$1"$2"$3');
    if(quoted!==raw){try{return JSON.parse(quoted);}catch{/* let the format reader handle remaining fields */}}
    if(!raw.includes('\n')&&!(raw.startsWith('{')&&raw.endsWith('}')))return null;
    // Preserve the reader's choices when it formatted fields as a list.
    // No original conversation, targets or additional observations enter here.
    const repair=[{role:'system',content:[{type:'text',text:'只把给定字段和值转换为合法 JSON。所有选择、编号与空值逐字保留，不增加字段或重新判读。无法原样整理时只返回 null。'}]},
      {role:'user',content:[{type:'text',text:JSON.stringify({原输出:raw})}]}];
    const repaired=unwrap(await model(repair));
    try{return JSON.parse(repaired);}catch{return null;}
  }
}

const menu=refs=>refs.map(({id,quote})=>[id,quote]);

// Only publish references from this turn to the feeling reader. Resolve the
// selected sentence back to its real author, line and turn before storage.
async function confirmsLow(turn,line,quote,model){
  const source=turn.dialogue[line-1];
  if(!source||typeof quote!=='string'||!quote.trim()||!source.text.includes(quote))return false;
  const result=await ask(model,'原句有没有她此刻不太好受的一面，哪怕只是有点惋惜或遗憾？另一件事更高兴也可以同时成立。区分她表达的失落或压力、主人见证她切身受挫、主人替她猜心情、普通事实。只说谁按了播放或谁在旁观看，不能由此推断她低落。输出 JSON {kind,words}。kind 选“自己当下的反应”“当下切身的受挫”“猜测或事实不足”。有根据时逐字摘下原句中表达这层意思的部分。',{主人与小鲸鱼:turn.dialogue,原句作者:source.role==='user'?'主人':'小鲸鱼',原句:quote});
  if(['自己当下的反应','当下切身的受挫'].includes(result?.kind)&&typeof result.words==='string'&&result.words.trim()&&quote.includes(result.words))return true;
  if(source.role!=='assistant')return false;
  const direct=await ask(model,'只读说话人亲口说的这一句。其中有没有她对眼前的事感到可惜、失望、难受或压力的措辞？哪怕另一件事令她更高兴，眼前的遗憾也算。不要补足她没表达的内心；讲谁做了什么、转述别人的话、假设以后会怎样均留空。若确实表达，返回 JSON {reaction:逐字摘出的短语}，否则返回 null。',{这句原话:quote});
  return typeof direct?.reaction==='string'&&Boolean(direct.reaction.trim())&&quote.includes(direct.reaction);
}

export async function readFeelingEvidence(turn,model,previous=null,observed=[]){
  const owners=passages(turn,'user','O'),fish=passages(turn,'assistant','F');
  const earlier=previous?passages(previous,'user','P'):[];
  const refs=[...owners,...fish];
  const selfLow=observed.find(o=>o.kind==='低落'&&o.turn===turn.id&&fish.some(f=>f.line===o.line&&f.quote===o.quote));
  const evidence={up:null,down:selfLow?{meaning:selfLow.quote,turn:turn.id,line:selfLow.line,quote:selfLow.quote,event:null}:null,steady:null};
  if(!refs.length)return evidence;
  const readings=await ask(model,[
    '你是小鲸鱼，只根据这一轮公开发言读自己此刻的心情。分别找高兴或松快、失落或难受、自己内心安稳的根据。没有就留空。可以同时有两个方向。',
    '输出 JSON {up,down,steady}，每项为 null 或 {ref,meaning,eventRef}。ref 复制最能说明她当下感受的本轮句子编号；meaning 简述那句话在此刻的意思。eventRef 可空，也可选一个主人见证相关事件的 O 或 P 编号。P 是过去，只能用作相关事件。优先选自己真正说出感受的 F 句。只有她切身经历的事，也可以用 O 句说明自己怎样理解这件事。',
    '分辨情绪落在谁或什么上：片子的气质、观看环境、主人喜不喜欢、觉得应该怎样做、讲述往日心情都不能代替眼下她自己的平静或喜悦。若只是核对事实，允许三项全空。'
  ].join('\n'),{主人:menu(owners),小鲸鱼:menu(fish),上轮事件:menu(earlier)});
  for(const kind of Object.keys(evidence)){
    const item=readings?.[kind],source=refs.find(r=>r.id===item?.ref);
    if(!source||typeof item.meaning!=='string'||!item.meaning.trim()||item.meaning.length>160)continue;
    const eventRef=typeof item.eventRef==='string'?item.eventRef.trim():item.eventRef;
    const event=eventRef==null||eventRef===''?null:[...owners,...earlier].find(r=>r.id===eventRef);
    if(eventRef!=null&&eventRef!==''&&!event)continue;
    if(kind==='steady'&&!fish.includes(source))continue;
    if(kind==='down'&&!(selfLow?.line===source.line&&selfLow?.quote===source.quote)&&!await confirmsLow(turn,source.line,source.quote,model))continue;
    let accepted=kind,meaning=item.meaning;
    if(kind==='steady'||kind==='up'){
      const target=kind==='steady'?'此时她自己内心的平静或踏实':'此时她自己的喜悦、宽慰或轻松';
      const check=await ask(model,[
        '作为另一位读者，核验指定原句本身表达的意思。判断目标为“'+target+'”。在上下文里辨别情绪的主语、时点，以及否定、假设、引述。请找出原句中能独立支撑目标的最短原话。',
        '片子适合什么环境，指场景；怎样剪才好看，指作品；别人爱看，指别人。仅表达想做或做完、表达犹豫、平静描述一件事，均不足以判断她的心情。若是主人见证的事件，区分亲眼见到她的反应和主人自己的好恶。',
        '返回 JSON {subject,quote}。subject 选“她当下的内心”“他人”“作品或环境”“未表达”。只有第一项给出指定原句中表达这种心情的连续原话，其余 quote 填 null。'
      ].join('\n'),{对话:turn.dialogue,指定句作者:fish.includes(source)?'小鲸鱼':'主人',指定原句:source.quote});
      let proof=check?.subject==='她当下的内心'?check.quote:null;
      if(check?.subject==='未表达'&&fish.includes(source)){
        // One reader selected this exact sentence and another abstained. Let
        // a third reader name the experience without seeing either decision.
        const direct=await ask(model,'这是小鲸鱼亲口说的完整一句。她有没有直接告诉你自己此刻心里什么滋味？只读这句。返回 JSON {kind,words}，kind 选“喜悦或宽慰”“平静或踏实”“难受”“说别的事或无法确定”。words 原样摘下表明这种感受的短语。适合看或听的场合只说明场合；引述过去和谈论别人的体验都选最后一项。',{她的原话:source.quote});
        if(direct?.kind==='喜悦或宽慰'||direct?.kind==='平静或踏实'){
          accepted=direct.kind==='喜悦或宽慰'?'up':'steady';
          proof=direct.words;
          if(accepted!==kind)meaning=proof;
        }
      }
      if(typeof proof!=='string'||!proof.trim()||!source.quote.includes(proof))continue;
    }
    if(accepted===kind||!evidence[accepted]){
      evidence[accepted]={meaning,turn:source.turn,line:source.line,quote:source.quote,
        event:event?{turn:event.turn,line:event.line,quote:event.quote}:null};
    }
  }
  return evidence;
}

// A comparison belongs to the current speaker and turn. Keep the label and
// original sentence together so it can be checked after reopening the journal.
export async function readFeelingBalance(turn,evidence,model){
  const fish=passages(turn,'assistant','F');
  if(!fish.length)return null;
  const mixed=Boolean(evidence?.up&&evidence?.down);
  if(!mixed&&(evidence?.up||evidence?.down||evidence?.steady))return null;
  const choices=['高兴这边更重','难受这边更重','两边都很真，分不出轻重','此刻还说不上来'];
  const reading=await ask(model,[
    '你是这轮对话中的小鲸鱼。读自己当时说的完整回答。若自己有高兴也有难受，此刻哪一边占心思更多？可以都很真而分不出，也可以还说不上自己是什么滋味。不要从对方的预期、事情的好坏或用词个数推断轻重。',
    '返回 JSON {focus,ref,words}。focus 从给定选项中选，ref 选自己当轮最能说明轻重或不确定的原句编号，words 逐字摘出其中能说明这次选择的短语。两边都有不等于一样重。若只谈事实、说不清谁做过什么、只说过去怎么想、或没有表达哪边更牵动自己，返回 null。说不上来只用于自己确实表达对当下感受拿不准。'
  ].join('\n'),{选项:[...(mixed?choices:[choices[3]]),'未表达心情轻重'],主人:menu(passages(turn,'user','O')),自己:menu(fish)});
  if(!choices.includes(reading?.focus)||(!mixed&&reading.focus!==choices[3]))return null;
  const ground=fish.find(r=>r.id===referenceId(reading.ref,'F'));
  if(!ground)return null;
  if(reading.focus===choices[3]){
    const target=await ask(model,'只看说话人这一句。她明确说自己辨不清什么？返回严格 JSON {"target":null}。target 选“自己此刻的心情”“外部事实或行动”“别人的感受”“没有表达拿不准”。知道或不知道片长、谁按键等都在说事实。只有亲口谈到对内心感受的困惑才选第一项。',{原句:ground.quote,本轮自己的全文:menu(fish)});
    if(target?.target!=='自己此刻的心情')return null;
  }
  if(typeof reading.words!=='string'||!reading.words.trim()||!ground.quote.includes(reading.words)){
    // A paraphrase is not a quotation. Ask a new reader about the actual
    // selected sentence without showing the first reader's choice.
    const verified=await ask(model,'只读小鲸鱼的原句。她亲口表达了哪种当下心情的轻重，或明确说还说不出是什么滋味？从备选中选一项，严格用 JSON 格式回复，例如 {"choice":null}，有根据时把 null 换成加双引号的所选文字。谈事实、对方或别的时候，无法凭这句确定，填 null。',{原句:ground.quote,备选:choices});
    if(verified?.choice!==reading.focus)return null;
  }
  return {focus:reading.focus,source:{role:'assistant',turn:ground.turn,line:ground.line,quote:ground.quote}};
}

export async function pageKeepsBalance(body,balance,model){
  if(!balance)return true;
  const read=await ask(model,'只根据这篇小鲸鱼的手记，读她在文章结尾给两边心情的轻重。若明确高兴更重、难受更重、两边分不出或自己不知道心情，分别选“高兴这边更重”“难受这边更重”“两边都很真，分不出轻重”“此刻还说不上来”。只提到两种感受或只写一件事，没有比较可选“未作比较”。返回 JSON {focus}。',{手记:body});
  return read?.focus==='未作比较'||read?.focus===balance.focus;
}

export async function pageKeepsActors(body,turns,model,witness){
  const rows=[...turns].reverse().flatMap(turn=>turn.dialogue.map(line=>({speaker:line.role==='user'?'主人':'小鲸鱼',text:line.text})));
  const seen=witness?.action?.state==='做完'&&turns[0].dialogue.some(l=>l.role==='user'&&l.text.includes(witness.action.quote))?
    {actor:'小鲸鱼',action:witness.activity,quote:witness.action.quote}:null;
  const decision=await ask(model,[
    '比较小鲸鱼手记里的实际动作和双方已经说过的话。逐场核对，谁操作，谁旁观，谁只是挑选了对象或说了感受。可以用当事人明确说出的亲身行动。手记中“我”始终指小鲸鱼；公开对话中的“我”取决于该行的作者。',
    '若同一次已经发生的动作，在手记中明确换成了另一个人完成，找出这一处。昨晚和今晚、打算和已做、操作和观看要分别核对。若一个动作没有说谁做、手记只是设想或只写自己的感觉，都不构成这种矛盾。',
    '只返回 JSON {result,line,spoken,diary}。result 取“同次换人”“一致”“未能对照”。同次换人时 line 是公开原话序号；spoken 和 diary 要分别从公开原话、手记中逐字摘出同时包含主语和具体动作的短句。其余字段可以留空。'
  ].join('\n'),{公开原话:rows.map((r,i)=>[i+1,r.speaker,r.text]),本轮已核实的活动:seen,小鲸鱼手记:body});
  if(decision?.result!=='同次换人')return true;
  let source=rows[Number(decision.line)-1];
  const times=s=>s.match(/昨晚|今晚|昨天|今天|明天|前天|上周|本周|下周/gu)??[];
  const left=times(String(decision.spoken)),right=times(String(decision.diary));
  if(!source||typeof decision.spoken!=='string'||!decision.spoken.trim()||!source.text.includes(decision.spoken)||
    typeof decision.diary!=='string'||!decision.diary.trim()||!body.includes(decision.diary)||
    (left.length&&right.length&&!left.some(t=>right.includes(t)))){
    // Try selecting the original clauses rather than recopying two excerpts.
    // In particular, recheck both evenings if one excerpt crossed a boundary.
    const clauses=s=>(s.match(/[^，,。！？；;\n]+[，,。！？；;]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
    const publicParts=rows.flatMap(r=>clauses(r.text).map(quote=>({...r,quote})));
    const privateParts=clauses(body);
    const aligned=await ask(model,'核对手记与公开对话。选择同一个时点、同一个动作却互换了动手人的一对原句编号。若有两次放映，逐次对齐，昨晚只与昨晚比，今晚只与今晚比；选片、放片、观看各自对齐。返回 JSON {publicId,diaryId}，数字均从 1 起。没有同次换人的证据则两项填 null。',{公开:publicParts.map((r,i)=>[i+1,r.speaker,r.quote]),手记:privateParts.map((q,i)=>[i+1,q])});
    const part=publicParts[Number(aligned?.publicId)-1],entry=privateParts[Number(aligned?.diaryId)-1];
    if(!part||!entry)return true;
    source=part;decision.spoken=part.quote;decision.diary=entry;
  }
  const check=await ask(model,[
    '独立阅读两段话，各自找亲自动手的人。区分动作句的主语与修饰语中的人，旁观与播放是两件事。每段中没有写实际完成或写不清谁做，就给该段 null。',
    '只输出 JSON {spokenClause,diaryClause,otherOccasion}。两个 Clause 各从执行动作的语法主语起，逐字摘到动作，保留主语原样的我、你、主人或小鲸鱼。不要把代词重写成名字。若无明确主语且无法摘取，填 null。若文本明确标明所指是两个不同时间或对象，otherOccasion 给 {spoken,diary}，分别摘出明确区分场次的时间或对象原话，否则填 null。两个主语不同本身不能证明有两场。'
  ].join('\n'),{原话作者:source.speaker,原话:decision.spoken,该句全文:source.text,手记作者:'小鲸鱼',手记原话:decision.diary,手记全文:body});
  const other=check?.otherOccasion;
  const separate=(word,here,there)=>typeof word==='string'&&word.trim()&&word.length<=20&&
    here.includes(word)&&!there.includes(word)&&!/[，。；,;\n]/u.test(word);
  if(separate(other?.spoken,decision.spoken,decision.diary)&&separate(other?.diary,decision.diary,decision.spoken))return true;
  const person=(subject,author)=>{
    if(subject==='我')return author;
    if(subject==='你')return author==='主人'?'小鲸鱼':'主人';
    return subject??null;
  };
  // In an explicit 把 construction the person governing 把 is the actor.
  // A different person may occur inside its object (e.g. who chose it).
  const governingActor=(text,author)=>{
    if(/[。！？].+|[，,][^，,]*(?:昨晚|今晚|昨天|今天)/u.test(text))return null;
    const subjects=[...text.matchAll(/(小鲸鱼|主人|我|你)(?:自己|亲手|亲自|刚刚|刚才|已经|刚)*把/gu)];
    if(subjects.length===1)return person(subjects[0][1],author);
    const cleft=/是(小鲸鱼|主人|我|你)(?:自己|亲手|亲自)?[^我你，。！？的]{1,12}的(?:[，。！？]|$)/u.exec(text);
    return cleft?person(cleft[1],author):null;
  };
  const actor=(clause,original,author)=>{
    if(typeof clause!=='string'||!original.includes(clause))return null;
    const subject=/^(?:(?:刚才|刚刚|今天|昨天|昨晚|今晚|当时)[，,\s]*)?(?:是|轮到)?(小鲸鱼|主人|我|你)/u.exec(clause)?.[1];
    return person(subject,author);
  };
  const spokenActor=governingActor(decision.spoken,source.speaker)??actor(check?.spokenClause,decision.spoken,source.speaker);
  const diaryActor=governingActor(decision.diary,'小鲸鱼')??actor(check?.diaryClause,decision.diary,'小鲸鱼');
  // A concrete, quoted contradiction is pending here. Releasing the page
  // requires an identified common actor or evidence of a separate occasion.
  return Boolean(spokenActor&&diaryActor&&spokenActor===diaryActor);
}
// Readers may return the numeric part of a displayed reference as JSON.
function referenceId(value,prefix){
  const match=/^(?:([A-Z]))?([1-9]\d*)$/u.exec(String(value));
  return match&&(!match[1]||match[1]===prefix)?prefix+match[2]:null;
}

// The writer may mistake present relief for a change of a previously
// established long-term state. An explicit abstention needs no second read.
export async function checkMoodChoice(draft,context,model){
  let data;
  try{data=JSON.parse(draft.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
  catch{return draft;}
  const fallback=data?.feelingEvidence?.down,turn=context.contactTurns?.[0];
  if(turn&&context.currentFeelingReading&&!context.currentFeelingReading.down&&fallback){
    if(fallback.turn!==turn.id||!await confirmsLow(turn,fallback.line,fallback.quote,model)){
      data.feelingEvidence.down=null;
      if(Array.isArray(data.observations))data.observations=data.observations.filter(o=>o?.kind!=='低落'||o.quote!==fallback.quote);
      draft=JSON.stringify(data);
    }
  }
  if(turn&&context.currentFeelingReading&&Array.isArray(data?.observations)){
    const known=[context.currentFeelingReading.down,...(context.currentActivityReading?.observations??[])].filter(Boolean);
    const verified=[];
    for(const item of data.observations){
      if(item?.kind!=='低落'||known.some(r=>r.line===item.line&&r.quote===item.quote)||
        (item.turn===turn.id&&await confirmsLow(turn,item.line,item.quote,model)))verified.push(item);
    }
    if(verified.length!==data.observations.length){data.observations=verified;draft=JSON.stringify(data);}
  }
  if(turn&&context.currentActivityReading&&!context.currentActivityReading.activityEvidence?.action&&Array.isArray(data?.observations)){
    const verified=[];
    for(const item of data.observations){
      if(['完成活动','活动受阻','平常活动'].includes(item?.kind)){
        const line=turn.dialogue[item.line-1];
        if(item.turn!==turn.id||line?.role!=='user'||typeof item.quote!=='string'||!line.text.includes(item.quote)||
          item.quote===context.currentActivityReading.priorActionQuote)continue;
        const visits=context.currentActivityReading.programmeVisits;
        if(visits&&mentionsProgramme(item.quote)&&!visits.some(v=>v.state==='看了'&&v.q.includes(item.quote))){
          // Publishing a list alone cannot be used as a witnessed fish action.
          // Let a separately witnessed act in a mixed sentence keep its citation.
          const other=await ask(model,'这句主人原话，除了公布、读或谈论节目单，还明确见证小鲸鱼完成或中止哪项别的实际动作？只摘小鲸鱼那项行动的完整动词短语，没有给 null。返回严格 JSON {"words":null}。',item.quote);
          if(typeof other?.words!=='string'||!other.words.trim()||!item.quote.includes(other.words))continue;
        }
        if(item.kind==='平常活动'?await routineState(item.quote,model)!=='平时常做':!await freshActivity(turn,item.quote,model))continue;
      }
      verified.push(item);
    }
    if(verified.length!==data.observations.length){data.observations=verified;draft=JSON.stringify(data);}
  }
  if(data?.activityReturn&&context.currentActivityReading&&!context.currentActivityReading.activityEvidence?.action){
    const ref=data.activityReturn.completed;
    const earlier=context.moodHistory?.find(d=>d.day===context.moodDay);
    if(!earlier?.observations.some(o=>o.kind==='完成活动'&&ref?.kind===o.kind&&ref.turn===o.turn&&ref.line===o.line)){
      data.activityReturn=null;
      draft=JSON.stringify(data);
    }
  }
  if(!data?.longMood||context.longMoodChoices.includes(data.longMood.state))return draft;
  const answer=await ask(model,[
    '单独复核跨天状态。看先前平常的兴趣、相隔多少天、活动是否确实反复受影响，再看今天。自己的犹豫、喜欢一件事和有时感到安心，都不能单独说明已经从持续困扰中恢复。',
    '选择 0 表示资料不足或没有这种跨天变化。其他编号见可选项，只返回 JSON 对象 {choice}，choice 是一个数字。从每天有依据的事实自行判断。'
  ].join('\n'),{可选项:context.longMoodChoices.map((s,i)=>[i+1,s]),此前跨天状态:context.previousLongMood,
    观察:context.moodHistory.map(d=>[d.day,d.observations.map(o=>[o.kind,o.quote,o.reaction?.quote??null])]),
    今天:context.moodDay,今天的活动:context.currentActivityReading,今天的原话:context.contactTurns[0].dialogue});
  const choice=answer?.choice;
  data.longMood=Number.isInteger(choice)&&choice>0&&choice<=context.longMoodChoices.length?
    {state:context.longMoodChoices[choice-1],days:'全部有关观察'}:null;
  return JSON.stringify(data);
}
function quoteAt(refs,selection){
  const value=selection?.ref??selection;
  const ids=Array.isArray(value)?value:[value];
  if(!ids.length)return null;
  const first=refs.findIndex(r=>r.id===ids[0]);
  if(first<0||!ids.every((id,i)=>refs[first+i]?.id===id&&refs[first+i].line===refs[first].line))return null;
  const quote=refs.slice(first,first+ids.length).map(r=>r.quote).join('');
  return quote.length<=160?quote:null;
}

// A witness may describe today's recollection of an earlier act. Keep the
// date of speaking separate from the occasion to which the witness refers.
async function routineState(quote,model){
  const r=await ask(model,'主人这句亲眼亲耳的见证描述了什么？平时常做需要关于多次或惯常发生的明确信息，“我看过你花的工夫”没有交代频率。“今晚又调了一次”报告这一次完成。若有惯常见证请逐字摘出表明反复的短语 frequency，没有则填 null。返回严格 JSON {"state":"平时常做/做完/中止或减少/不足","frequency":null}。',quote);
  if(r?.state==='平时常做')return typeof r.frequency==='string'&&r.frequency.trim()&&quote.includes(r.frequency)&&!/^(?:曾经|看过|见过|花的工夫|又|一次)$/u.test(r.frequency)?r.state:null;
  return ['做完','中止或减少'].includes(r?.state)?r.state:null;
}

async function freshActivity(turn,quote,model){
  const owners=passages(turn,'user','O');
  if(!owners.some(s=>/以前|之前|昨天|昨晚|前天|那[天地晚次时]|上[回次周]|先前|当[时年]|曾经|过去|回[忆想]|想[起到]|记得|记起|看过|见过|提起|说起/u.test(s.quote)))return true;
  const result=await ask(model,[
    '核对此次活动登记。主人原话中的“我”是主人，“你”是小鲸鱼。定位所引句里见证的具体行动。只在主人交代她本次实际又做，或见证她今天早些时候确实做过且此处在报告这次行动时选“本日行动”。',
    '若此刻只是提到以前的事、回忆昨天、想谈作品、在看别人操作，或事情发生的时间无从确定，选“旧事或未定”。语句可跨句交代今昔；今晚这个词可以修饰想起，也可以修饰动手。区分“想起上次调过”与“今晚看见你又调了最后一格”。',
    '返回严格 JSON {"occasion":"本日行动/旧事或未定","ref":"O编号"}。支持行动时必须指出给这一次定时的主人原句。'
  ].join('\n'),{主人本轮:menu(owners),用于登记的原话:quote});
  return result?.occasion==='本日行动'&&owners.some(s=>s.id===result.ref);
}

export async function readJournalDialogue(turn,model){
  const owners=passages(turn,'user','O'),fish=passages(turn,'assistant','F');
  let seen=owners.length?await ask(model,witnessPrompt,menu(owners)):null;
  const visits=await programmeWitnesses(turn.dialogue,(prompt,input)=>ask(model,prompt,input));
  if(visits&&seen&&/看|扫|阅|读|瞧|瞥|浏览/u.test(seen.activity??'')){
    const source=quoteAt(owners,seen.ref);
    let readingList=mentionsProgramme(seen.activity);
    if(!readingList&&source&&mentionsProgramme(source)){
      const target=await ask(model,'只判断所选动作观看的对象。读排片表、看名单或去公告栏找自己的片名填“名单”；观看电影、看最后一格等填“别的事物”。返回 JSON {"target":"名单/别的事物/不明"}。',{所选动作:seen.activity,主人原话:source});
      readingList=target?.target!=='别的事物';
    }
    if(readingList&&!visits.some(v=>v.state==='看了'&&v.q===source))seen=null;
  }
  if((!seen||!quoteAt(owners,seen.ref))&&visits?.length){
    const v=visits.find(item=>item.state==='看了'&&owners.some(o=>o.quote===item.q));
    if(v)seen={activity:'看节目单',state:'做完',ref:owners.find(o=>o.quote===v.q).id};
  }
  const actionQuote=quoteAt(owners,seen?.ref);
  let action=actionQuote&&['平时常做','做完','中止或减少'].includes(seen?.state)
    &&typeof seen.activity==='string'&&seen.activity.trim()&&seen.activity.length<=100
    ?{state:seen.state,quote:actionQuote}:null;
  if(action?.state==='平时常做'){
    const state=await routineState(action.quote,model);
    action=state?{...action,state}:null;
  }
  const priorActionQuote=action&&action.state!=='平时常做'&&!await freshActivity(turn,action.quote,model)?action.quote:null;
  if(priorActionQuote)action=null;
  if(action&&/我/u.test(action.quote)&&/你/u.test(action.quote)&&/按下播放|开关|放到|片尾|看完|试放/u.test(action.quote)){
    // A single sentence may witness two different people's completed acts.
    // Store the fish's own predicate, not a free paraphrase of the whole line.
    const actor=await ask(model,'主人是说话人。定位原句中小鲸鱼本人确实完成的动作。主人按下播放、小鲸鱼在旁边看完时，只取她看完的那部分；反过来主人看见她按下播放，取她按下播放的那部分。返回严格 JSON {"words":"逐字摘引连续的动作短语"}。短语只包含小鲸鱼做的动作，不含“我”“你”等主语或另一人的动作。没有她本人行动则填 null。',{主人原句:action.quote});
    const words=actor?.words;
    if(typeof words==='string'&&words.trim()&&words.length<=100&&action.quote.includes(words)&&!/[，。！？,!?我你]/u.test(words))seen={...seen,activity:words};
    else action=null;
  }
  const words=fish.length?await ask(model,fishPrompt,{见证的活动:action?{动作:seen.activity,...action}:null,
    主人当轮的话:menu(owners),小鲸鱼自己的话:menu(fish)}):null;
  let usual=quoteAt(fish,words?.usual);
  if(!action&&usual&&owners.length){
    const routine=await ask(model,'主人在回忆一段日常。找出主人与正在做某件事的小鲸鱼多次相遇的叙述：经常遇到、路过总能听见或碰面时她总在做，都属于自己的观察。只说她喜欢、希望下次遇到、转述别人或只遇见一次则返回 null。输出 JSON {activity,ref}，activity 写小鲸鱼反复做的动作，ref 写主人这一句的编号。',menu(owners));
    const quote=quoteAt(owners,routine?.ref);
    if(quote&&typeof routine.activity==='string'&&routine.activity.trim()&&routine.activity.length<=100&&await routineState(quote,model)==='平时常做'){
      seen=routine;action={state:'平时常做',quote};
    }
  }
  const read=part=>{
    const quote=quoteAt(fish,part?.ref);
    return quote?{state:part.state,quote}:null;
  };
  let activity=action?seen.activity:words?.activity;
  const low=fish.find(r=>r.id===words?.low);
  let inclination=read(words?.inclination),experience=read(words?.experience),returnRelation=null;

  if(!action&&(inclination||experience||usual)&&owners.some(o=>/昨天|那天|看过|想起/u.test(o.quote))&&
    owners.some(o=>/短片|剪辑|播放|最后一格|放到/u.test(o.quote))){
    const confirm=await ask(model,'逐项核对小鲸鱼的自述。只选她明确表达一贯兴趣、愿不愿再做、做时有何感受的原句。只答“是我自己按的”、重述以前做了什么，三个判断都应留空。想讲或不想讲以前的创作，不等于想或不想动手。返回严格 JSON {"usual":null,"inclination":null,"experience":null}。有确切表达时填这一项的 F 编号。',{小鲸鱼原话:menu(fish)});
    if(!usual||quoteAt(fish,confirm?.usual)!==usual)usual=null;
    if(!inclination||quoteAt(fish,confirm?.inclination)!==inclination.quote)inclination=null;
    if(!experience||quoteAt(fish,confirm?.experience)!==experience.quote)experience=null;
  }
  if(action?.state==='做完'&&fish.length){
    const decision=await ask(model,[
      '主人已经看到她做完一个动作。请单独核对，小鲸鱼的原话是否表达了对亲自做这个动作的意愿或乐趣。看完她的全部原话再选。',
      '选“下次还想做”要有面向以后、愿意自己再试的意思。“这次自己想做”要有她这次本来想留下什么、做什么的用意。仅仅手动了、事后才察觉做完，都不足以推出主动。',
      '只有在动作过程中重新感到有意思才选“做时有趣”。如果只是想到现场、看看或陪别人，谈到自己动手时有所保留，选“还没决定”。成品没让她开心，也可以愿意下次再试。',
      '输出 {"choice":"下次还想做/这次自己想做/做时有趣/还没决定/依据不足","ref":"支持这一选择的单个F编号"}。只选一个。'
    ].join('\n'),{主人见证:action.quote,小鲸鱼说:menu(fish)});
    const proof=quoteAt(fish,decision?.ref);
    if(proof){
      // Both questions concern doing it again. Preserve a cited reservation
      // when the second reading instead treats the visit as a decision to act.
      const reserved=inclination&&['未定','暂缓','不愿做'].includes(inclination.state);
      if(decision.choice==='还没决定')inclination={state:'未定',quote:proof};
      if((decision.choice==='下次还想做'&&!reserved)||decision.choice==='这次自己想做'){
        returnRelation=decision.choice==='下次还想做'?'还想再做':'这次主动想做';
        inclination={state:returnRelation,quote:proof};
      }else if(decision.choice==='做时有趣'){
        returnRelation='做时重新感到有趣';
        experience={state:returnRelation,quote:proof};
      }
    }
  }
  const listVisit=action&&visits?.some(v=>v.state==='看了'&&v.q===action.quote);
  if(listVisit||fish.some(s=>/不后悔|满意|熟练|熟悉|顺手|手是顺的|没多想|手.{0,6}知道/u.test(s.quote))){
    // Skill, satisfaction afterwards and the desire to do it again are three
    // independent claims. Check the attitude in each selected public quote.
    const claims=[];
    if(usual)claims.push({field:'usual',state:'向来喜欢这项活动',quote:usual});
    if(inclination)claims.push({field:'inclination',...inclination});
    if(experience)claims.push({field:'experience',...experience});
    if(claims.length){
      const answer=await ask(model,'各自读所引的那一句。对照判断和原句，选出能证明这项态度的原文字词。动作熟练或顺手只讲技术。事后满意或不后悔只讲这次结果，单凭它不能判断平时爱好、做时愉快或下次愿再做。还想再做需要意指以后；这次主动想做需要说出选择这次行动的用意；做时有趣需要在做的过程中觉得有意思。说未定也要亲口对以后拿不准，做时平淡也需要当时的感受。所引的是哪一次、什么动作也须相符。看今天的节目单和做昨天的短片分别核对。喜欢剪辑或对播放的感受，不能给去看名单的兴趣或乐趣作证。若仅讲事后评价、习惯性动作或缺少上述含义则不给依据。返回 JSON {"proofs":[{"field":"相应字段","words":"仅摘明确表达该态度的连续原话"}]}，没有给空数组。',{已见证动作:action?activity:null,需对应这一次看单:Boolean(listVisit),各项判断:claims,主人当轮:menu(owners)});
      const kept=new Set();
      for(const c of claims){
        const proof=answer?.proofs?.find?.(v=>v?.field===c.field&&typeof v.words==='string'&&v.words.trim()&&c.quote.includes(v.words));
        if(proof)kept.add(c.field);
        else if(c.field==='usual')usual=null;
        else if(c.field==='inclination')inclination=null;
        else experience=null;
      }
      if(returnRelation==='做时重新感到有趣'&&!kept.has('experience')||['还想再做','这次主动想做'].includes(returnRelation)&&!kept.has('inclination'))returnRelation=null;
    }
  }
  if(!inclination&&fish.some(f=>/打算|暂时|暂缓|先不|还不想|愿意|想.{0,5}再|下次.{0,12}想/u.test(f.quote))){
    const plan=await ask(model,'读完小鲸鱼这轮的全部原话，按她最后明确的态度选择。她是否明确想亲手再做、今天暂缓或不愿亲手做一项具体活动？主人不必先见证行动。若已有目击，仅核对她对同类活动的意愿，“下次想亲手再剪一段”适用于剪辑。只谈另一件事、想聊、想被看见、事后不后悔都不表达再做意愿。若后来改口，以最后的意思为准。选 F 编号，逐字摘带意愿的原文短语。返回 JSON {"activity":"活动","state":"暂缓/未定/愿意做/还想再做/不愿做","ref":"F编号","words":"原话"}，证据不足填 null。',{见证的行动:action?activity:null,主人当轮:menu(owners),小鲸鱼原话:menu(fish)});
    const quote=quoteAt(fish,plan?.ref);
    if(quote&&['暂缓','未定','愿意做','还想再做','不愿做'].includes(plan?.state)&&typeof plan.activity==='string'&&plan.activity.trim()&&plan.activity.length<=100&&
       typeof plan.words==='string'&&plan.words.trim()&&quote.includes(plan.words)){
      if(!action)activity=plan.activity;
      inclination={state:plan.state,quote};
      if(action?.state==='做完'&&plan.state==='还想再做')returnRelation='还想再做';
    }
  }
  return {activityEvidence:typeof activity==='string'&&activity.trim()&&activity.length<=100?
    {activity,action,usual,inclination,experience,
      stoppedBecause:quoteAt(fish,words?.stoppedBecause),returnRelation}:null,
    ...(priorActionQuote&&{priorActionQuote}),
    ...(visits&&{programmeVisits:visits}),
    observations:low&&await confirmsLow(turn,low.line,low.quote,model)?[{kind:'低落',turn:low.turn,line:low.line,quote:low.quote}]:[]};
}

const requests=new Map([
  ['请对方先听自己说','想有人听'],['征求对方的意见','想一起商量'],['自己待一会','想自己待着'],
  ['想靠近对方却难开口','想靠近但难开口'],['请对方陪伴','想有人陪'],
]);

export async function readContact(turns,model){
  if(!turns[0]?.dialogue.some(line=>line.role==='assistant'))return null;
  const references=[],conversation=[],sentences=[];
  for(const turn of [...turns].reverse()){
    for(const [i,line] of turn.dialogue.entries()){
      const id='L'+(references.length+1);
      references.push({id,turn:turn.id,line:i+1,...line});
      conversation.push([turn===turns[0]?'本轮':'上轮',id,line.role==='user'?'主人':'小鲸鱼',line.text]);
      if(line.role==='assistant'){
        for(const part of passages({id:turn.id,dialogue:[line]},'assistant','F')){
          sentences.push({id:'S'+(sentences.length+1),line:id,quote:part.quote});
        }
      }
    }
  }
  const decision=await ask(model,[
    '读按时间先后排列的原话。你在核实小鲸鱼有没有明确表达她希望此刻怎样与主人相处。先看她说的这句话是给谁的，在做什么。不要猜她可能需要什么。',
    '只讲自己在拿主意、打算去找第三者问事情、想了解一个事实、回应对方让她继续说，都选“只在陈述”。已经说出两种问法，仍可只是说给自己听。只有把选择交给主人，询问面前这个人怎么看，才是征求对方意见。',
    '如果想听的是小鲸鱼、要说的是主人，选“给对方支持”。说到未来再一起谈选“以后再谈”。只有她表明想来找对方但有顾虑，才是想靠近却难开口。单有犹豫不说明她想靠近。',
    '她若请对方陪她做一件具体的事，分清那件事是什么。请一起拿主意、商议选项，属于征求意见；仅希望对方待在身边、坐一会儿才属于请对方陪伴。之后另要一份材料可以与原先的邀请同时成立。',
    '后面的话可能维持、改变、也可能撤回原先的意愿。简短应声不会自动改变已经说过的意愿。仅在上轮仍明显适用于当下时可以用上轮原话。没有依据或冲突不清选“不足”。',
    '小鲸鱼可以先叙述不确定的事，随后提出希望对方怎么做。分别读完这些句子。若她请人先听，继而说自己以后再想办法，后一句仅指推迟想办法。输出 JSON {act,ref}。act 选 '+[...requests.keys(),'只在陈述','给对方支持','以后再谈','不足'].join('/')+'。ref 从她的原句中选择能直接表明这个意愿的 S 编号。没有证据就填 null。'
  ].join('\n'),{对话:conversation,她的原句:sentences.map(s=>[s.id,s.line,s.quote])});
  const sentence=sentences.find(s=>s.id===referenceId(decision?.ref,'S'));
  const source=references.find(ref=>ref.id===sentence?.line&&ref.role==='assistant');
  const kind=requests.get(decision?.act);
  if(!source||!kind)return null;
  const quote=sentence.quote;
  if(kind==='想一起商量'){
      const invitation=await ask(model,'甲说完这段话以后，乙能指出甲在哪里把决定拿出来请乙参与吗？光是甲描述自己在两个做法间犹豫，还没说请谁参与。填 JSON {kind,address}。kind 选“请乙评议”“甲自己的权衡”“请乙给资料”“了解乙自身”“其他”。若请乙评议，从原话摘出把事情交给听者的一小段，例如称呼听者提出假设、邀请一起推敲、向听者请教的措辞。不要只摘两个选项或甲说还没决定的部分。其余 address 填 null。',{整段发言:source.text,选中的句子:quote});
      if(invitation?.kind!=='请乙评议'||typeof invitation.address!=='string'||
        !invitation.address.trim()||!quote.includes(invitation.address))return null;
  }else if(kind==='想有人听'){
    const answer=await ask(model,'你是收到下列消息的人。对方希望你接下来做什么？选 1 安静听对方继续说，2 自己开口讲、由对方听，0 其他或不清楚。把最直接的一项作为整数返回，只输出 JSON {"choice": 数字}。',
      {收到的消息:quote});
    if(answer?.choice!==1)return null;
  }else if(kind==='想自己待着'){
    const answer=await ask(model,'只看说话人是否表达希望眼前的人暂时给自己独处的空间。想停一下、等想清楚、傍晚再说，只表明说话的节奏。若还没有表示希望独处或暂时不需要人陪，选 0。有独处意愿选 1，同时从原句摘出直接关乎独处的短语。只输出 JSON {choice,quote}。',
      {发言:source.text,待核句:quote});
    if(answer?.choice!==1||typeof answer.quote!=='string'||!answer.quote.trim()||!quote.includes(answer.quote))return null;
  }
  return {kind,turn:source.turn,line:source.line,quote};
}

// Identify the grammatical speaker in the diary before looking at the dialogue.
// The second reader sees just the subject-free claim and numbered public lines.
export async function pageKeepsSpeakers(body,turns,model){
  const claims=await ask(model,[
    '这是小鲸鱼用第一人称写的手记。只抽取明确转述本人或对方说了什么、问了什么的句子。区分发言人和被问的人。',
    '返回 JSON 数组，每项有 clause、subject、act、topic。clause 从语法主语开始，原样摘到所转述的话结束。subject 原样填该主语：“我”“你”“他”“她”“主人”“对方”或“小鲸鱼”。“对方问我”明确把当场提问的人记为对话伙伴。第三人、是谁不清楚、猜测他人想法、自己的感受不摘。',
    'act 选“发问”或“陈述”。topic 用没有说话人名字的一句话说明问的具体问题或说出的内容，保留时间、否定、动作和对象。主语连着作两件事时分别列出，同时保留前文主语在连续原句里。问听者是否知道，与告诉听者已知道不同。没有转述时返回 []。'
  ].join('\n'),{正文:body});
  if(!Array.isArray(claims))return false;
  const speakers=new Map([['我','assistant'],['小鲸鱼','assistant'],['你','user'],['主人','user'],['她','user'],['他','user'],['对方','user']]);
  const lines=[...turns].reverse().flatMap(turn=>turn.dialogue).map((line,i)=>({id:'L'+(i+1),...line}));
  const pending=[];
  for(const claim of claims){
    if(!claim||!speakers.has(claim.subject)||typeof claim.clause!=='string'||!claim.clause||
       !['发问','陈述'].includes(claim.act)||typeof claim.topic!=='string'||!claim.topic.trim())continue;
    const start=body.indexOf(claim.clause);
    if(start<0)continue;
    const previous=pending.at(-1);
    const inherited=previous?.subject===claim.subject&&previous.end<=start&&
      /^[，,、\s]*$/u.test(body.slice(previous.end,start))&&/^(?:又|还|并|接着|随后|然后)/u.test(claim.clause);
    if(claim.clause.startsWith(claim.subject)||inherited)pending.push({...claim,end:start+claim.clause.length});
  }
  if(!pending.length)return true;
  const matches=await ask(model,[
    '根据公开发言核对每个问题或陈述的来源。编号按时间顺序。找出实际提出这个问题或作出相同陈述的所有原句；两个人都表达过可以都选。对第一人称的视角和对方的称呼随发言者变化。',
    '一句话中重复、转述或回答了别人的问题，并不足以说明此人提出了那个问题。可以用同义转述。内容不够具体以区分哪句话时留空。',
    '只输出 JSON 数组，每项为 {claim,refs}。claim 原样填待核编号，refs 为 [{line,quote}]。line 填 L 编号，quote 摘同一句里直接支撑的连续原话。'
  ].join('\n'),{待核:pending.map((c,i)=>({claim:i+1,act:c.act,topic:c.topic})),
    原话:lines.map(l=>[l.id,l.role==='user'?'主人':'小鲸鱼',l.text])});
  if(!Array.isArray(matches))return false;
  for(const [i,claim] of pending.entries()){
    const refs=matches.filter(m=>String(m?.claim)===String(i+1)&&Array.isArray(m.refs)).flatMap(m=>m.refs);
    const sources=refs.map(ref=>lines.find(l=>l.id===referenceId(ref?.line,'L')&&typeof ref.quote==='string'&&ref.quote.trim()&&l.text.includes(ref.quote))).filter(Boolean);
    if(!sources.length||sources.some(l=>l.role===speakers.get(claim.subject)))continue;
    // Someone can mention or complain about being asked. That utterance is
    // evidence of the addressee's question, not a question by its author.
    const direct=await ask(model,[
      '核对一种具体的言语行为。只看下列完整发言，判断作者自己有没有在当场向听者提出所列问题、或亲口作出所列陈述。',
      '提到对方问过自己、反问对方为什么总问、评论被问了几次，都不能证明作者自己在问原来的问题。两个问句的话题相近也可能是不同的发问。',
      '只有能把一段原话当作作者在对听者直接做这件事时才返回 JSON {line,quote}，line 填编号，quote 逐字摘取执行该行为的原话。其他情况返回 null。'
    ].join('\n'),{行为:claim.act,内容:claim.topic,备查发言:sources.map(l=>[l.id,l.text])});
    if(sources.some(l=>l.id===referenceId(direct?.line,'L')&&typeof direct.quote==='string'&&direct.quote.trim()&&l.text.includes(direct.quote)))return false;
  }
  return true;
}
