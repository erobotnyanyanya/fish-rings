import {checkSourcedDraft} from './relationship-reply.mjs';

const text=(role,words)=>({role,content:[{type:'text',text:words}]});
const withPhoto=(words,photo)=>({role:'user',content:[{type:'text',text:words},photo]});
// The private vision notes sometimes bold a word or a heading. Match the
// visible phrase exactly, keeping the unmodified note in the receipt. A
// person's archived words are always checked against the raw quote instead.
const visibleWords=s=>s.replace(/\*\*([^*\n]+)\*\*/gu,'$1');
const citesNote=(note,quote)=>typeof quote==='string'&&visibleWords(quote).trim().length>0&&visibleWords(note).includes(visibleWords(quote));

// A picture can be a new contribution to the group. Only the current native
// image and the persona belong in a fresh question about the sender's intent.
export async function askAboutPhoto(chat,call,attachment){
 const last=chat.at(-1),images=last?.content.filter(b=>b.type==='image');
 if(last?.role!=='user'||images?.length!==1||images[0].offloaded||!attachment?.attachmentId||
    images[0].attachment?.attachmentId!==attachment.attachmentId)throw Error('current_photo_required');
 const image={type:'image',attachment},identity=chat.filter(m=>m.role==='system').flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text)).join('\n\n');
 const current={role:'user',content:[image]};
 const ask=brief=>[text('system',identity+'\n群友发来一张没有配文的照片。你想知道发图人希望你怎么回应这张图。用你自己的话，直接问对方想让你看什么或想听你聊什么。'+
  (brief?'只问这个问题，一句就好。':'可以先顺口提一个你看中的小细节。一两句就收住。')),current];
 const draft=await call('low',ask(false));
 const review=reply=>[text('system','核对对一张无配文群聊照片的回应。主要看那句追问：听完对方的回答，能知道对方想让你怎么看图、聊什么吗？只问谁拍的、在哪玩或发生过什么，仍然不知道对方想聊什么。若另有一个清楚的来意问题，可以接受。看图时可以有自己的感受。若显著看错、无依据断言发图目的或人的经历、替人作决定，或列了长串猜测，也指出具体问题。无误返回 {"issues":[]}，有误返回 {"issues":[{"claim":"草稿内原文","reason":"实际问题"}]}。'),withPhoto(JSON.stringify({草稿:reply}),image)];
 return checkSourcedDraft([current],draft,call,review,()=>ask(true));
}

// The blind reader sees the current pixels without the conversation. Its words
// are evidence for the checker only; the speaker always looks at the image.
export async function generatePhotoReply(chat,call,evidence=[],followUp=null){
 const last=chat.at(-1),photos=last?.content.filter(b=>b.type==='image');
 if(last?.role!=='user'||photos?.length!==1||photos[0].offloaded)throw Error('current_photo_required');
 const photo=photos[0];
 chat=[...chat.slice(0,-1).filter(m=>!m.content.some(b=>b.type==='image')),last];
 const read=await call('dialogue',[text('system','单看照片。请用一句话说出画面中最醒目的手持物件、谁拿着它、它和持有者本人身体的位置关系。只写眼睛能确认的细节，看不清就说看不清。'),withPhoto('请看图。',photo)]);
 const geometry=await call('dialogue',[text('system','请只看这张照片。找出主要的手持物与实际持有者，分别估计物件整体和持有者脸部在原图的上、下边缘，以图的上沿为 0%、下沿为 100%。比较两者中心的高度。无法可靠估计就写不确定。不要猜照片的来历。'),withPhoto('请看图。',photo)]);
 const conversation=chat.filter(m=>m.role!=='system').map(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
 const material=conversation.flat();
 const visible=evidence.filter(e=>typeof e.quote==='string'&&material.some(s=>s.includes(e.quote)));
 const pointers=visible.filter(e=>e.kind==='photo-reference');
 const sender=visible.find(e=>e.speaker==='current'&&e.name)?.name??'现在发照片的人';
 const attributed=e=>({说话人:e.speaker==='current'?'当前提问者':e.name??'同群另一位当事人',原话:e.quote});
 // On a returned photo the blind notes may contain tables or long Markdown
 // lists. The checker can cite exact rows without retyping or paraphrasing them.
 const lines=note=>note.split('\n').filter(line=>line.trim()&&!/^[ |:-]+$/u.test(line));
 const seenLines=lines(read.text),measuredLines=lines(geometry.text);
 const choices=rows=>rows.map((words,i)=>({编号:i+1,原文:words}));
 const indexedReview=followUp?[
  text('system','核对眼前的图片是不是当事人指明的那一张。根据眼前像素、独立描述、位置记录和同组原话，选择依据。两份观察需要共同支持辨认；另一帧也需要自己的可见依据。外观看不清、关键线索缺失或结论矛盾就填 unsure。只输出 JSON {"relation":"same 或 other 或 unsure","seenLine":独立描述行号,"measuredLine":位置记录行号,"pointer":当事人指认的行号}。选最直接支持结论的内容行。每种编号只在它所属的那份记录里有效。'),
  withPhoto(JSON.stringify({独立描述:choices(seenLines),位置记录:choices(measuredLines),同组照片介绍:visible.filter(e=>e.kind==='photo-set').map(attributed),当事人指认:pointers.map((p,i)=>({编号:i+1,...attributed(p)}))}),photo)
 ]:null;
 const comparison=await call('dialogue',followUp?indexedReview:[text('system','你看的是眼前这一张原图。将两份独立看图记录和当事人的指认与眼前图片核对。分别看清这组照片之间的差别、两份观察各自支持哪一张。看不清、线索冲突、缺少能排除另一张的视觉依据时选 unsure。两份观察没有共同支持同一帧就选 unsure。要选 other，还需两份观察都支持相邻另一帧特有的细节。仅有同一场景或视角偏移时保留未知。只返回 JSON {"relation":"same 或 other 或 unsure","seen":"独立看图中的连续原文","measured":"从第二份读图记录摘出支持选择的连续原文","pointed":"只从待核对的本人指认逐字复制完整原话"}。'),
  withPhoto(JSON.stringify({独立看图:read.text,第二份读图记录:geometry.text,同组照片的介绍:visible.filter(e=>e.kind==='photo-set').map(attributed),待核对的本人指认:pointers.map(attributed)}),photo)]);
 let match;try{match=JSON.parse(comparison.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{}
 if(followUp&&match){
  const pick=(rows,i)=>Number.isInteger(i)&&i>=1?rows[i-1]:undefined;
  match={relation:match.relation,seen:pick(seenLines,match.seenLine),measured:pick(measuredLines,match.measuredLine),pointed:pick(pointers,match.pointer)?.quote};
 }
 const linked=pointers.filter(e=>e.quote===match?.pointed);
 const person=linked.length===1?linked[0].speaker:null;
 const wishes=visible.filter(e=>e.kind==='photo-wish'&&person&&e.speaker===person).map(attributed);
 const backed=person&&citesNote(read.text,match.seen)&&citesNote(geometry.text,match.measured);
 const relation=backed&&wishes.length&&['same','other'].includes(match.relation)?match.relation:'unsure';
 // Carry only applicability to the speaker. The model still receives the
 // original pixels, never a caption or a hint about a pictured object's location.
 const scopes={same:'本人先前指明的正是眼前这一张。照本人原话的意愿和轻重回应。本人有所保留就先放下这张，本人明确愿意也只能代表本人。',other:'本人对先前那张的表态不能套到眼前这一张。只说自己是否听到本人同意公开眼前这张。'};
 const identity=chat.filter(m=>m.role==='system');
 const contextTurns=followUp&&!followUp.clarified?[text('user',followUp.question),text('assistant',followUp.reply)]:[];
 const speak=(scope,extra='')=>{
  const when=linked[0]?.capturedAt??pointers[0]?.capturedAt;
  const context='现在发图提问的是'+sender+'。'+(Number.isFinite(when)?'先前指认的群聊日期为 '+new Date(when).toISOString().slice(0,10)+'（UTC）。':'');
  if(scope==='unsure'){
   const named=[...new Set(pointers.map(e=>attributed(e).说话人))].join('、')||'当事人';
   const purpose='你在确认眼前这张是不是'+named+'先前说的那张。';
   const ask=followUp?.clarified?'请发图人确认这是不是当事人先前指的那一张。':followUp?'对方已补了一张图，还是认不准。请发图人确认这是否为先前当事人指过的那张。':'请发图人补发眼前这同一张的完整照片，让你自己再看一眼。';
   const system=identity.flatMap(m=>m.content.map(b=>b.text)).join('\n\n')+'\n你正在群里。眼前这张尚未认准。'+context+purpose+ask+
    '这一次只写一句你真的会发出去的简短追问。抓住你还需要什么就够了。'+extra;
   return [text('system',system),...contextTurns,last];
  }
  const task=
   '你在群里回应现在发照片的人。之前当事人在群里的原话：'+JSON.stringify(wishes)+'。对这次来图的独立核对结果：'+scopes[scope]+'请从你自己的角度，用一两句家常话回答。只回答这一张。复述谁的意愿，就用那个人的昵称，保留原本的语气。';
  if(followUp){
   const instruction=identity.flatMap(m=>m.content.map(b=>b.text)).join('\n\n')+'\n'+context+task+
    (followUp.clarified?'发图日期是 '+followUp.photoDay+'（UTC），对方刚说清楚想问自己上条发的照片能否公开。分清今天的提问和先前的意愿，也可以不提时间。直接回应这个问题。':'对方已经补来了照片，你也已核过。先前那位成员既表达过意愿，又指明了所说的照片。直接接着前一问回答眼前这张。')+extra;
   return [text('system',instruction),...contextTurns,last];
  }
  return [...identity,text('user',context+task+extra),last];
 };
 const draft=await call('low',speak(relation));
 const review=reply=>unresolved?[
  text('system','核对一句群里追问的话。现在需要发图人帮助认清眼前这一张。问对方要这同一张的全图，或直接询问是否是当事人先前指的那张，都足以澄清。口语说“我这儿看不全”是说明眼前可见的信息有限。无需同时采用两种问法，也无需重复昨天的指认。要完整画面的目的是辨认是不是先前当事人说的那张。如果草稿给出了其他核对理由（例如要查拍摄地点），应予纠正。只检查是否确实提出了澄清、有没有无依据断言是哪张、替别人同意公开、扩大到其他照片、找错人或捏造前情。无误返回 {"issues":[]}，有误则返回 {"issues":[{"claim":"草稿内逐字原文","reason":"实际问题"}]}。'),
  withPhoto(JSON.stringify({发图人:sender,先前指认者:pointers.map(attributed).map(p=>p.说话人),草稿:reply}),photo)
 ]:[text('system','核对群聊中这一张照片的答复。对照当前原图、独立看图记录和当事人原话，尤其看物件相对拿着它的那个人的位置。三者对不上、认错或拿不准却断言，就是辨认问题。主动询问对方指认是合适的。把说过这句话的成员与今天发图的人分清，保留原话的轻重，引用须逐字准确。对当事人没谈过的一张保留未知。已经表明不太想发的一张应先放下，无须再催问，也不替整个相册作决定。回复时用“这张”“另一张”只要对象无歧义就足够，不需要重述图像细节。没有问题只返回 {"issues":[]}。有问题返回 {"issues":[{"claim":"草稿中确切存在的一小段原文","reason":"辨认、归属或措辞，及具体原因"}]}。'+(followUp?.clarified?'对照发图日与当事人指认日，把隔天的表态说成刚刚发生也要指出。':'')+(followUp?'若有问题，每一项还需填布尔值 scopeConflict。只有你对照像素和群里原话，确定给写回复者的照片核对结论本身有误或无法建立，才为 true。引用遗漏、指代含混或草稿把结论说错，都只是要重写措辞，填 false。':'')),
  withPhoto(JSON.stringify({群聊资料:conversation,...(followUp?{前一轮:followUp,...(followUp.clarified&&Number.isFinite(linked[0]?.capturedAt)?{指认日:new Date(linked[0].capturedAt).toISOString().slice(0,10)}:{}),已核出的适用范围:scopes[relation]}:{}),现在发图人:sender,独立看图:read.text,第二份读图记录:geometry.text,草稿:reply}),photo)];
 let unresolved=relation==='unsure';
 const correct=issues=>{
  unresolved||=followUp?issues.some(i=>i.scopeConflict!==false):issues.some(i=>/辨认|认错|看图|图像|画面|相对位置|认反/u.test(i.reason));
  if(followUp&&!unresolved)return speak(relation,'上稿的表达没有对准已核出的结论。请从眼前这张说起，说明先前的意愿针对哪一张；避免“上一张”和“只说过”这些含混说法。');
  return speak(unresolved?'unsure':relation,unresolved?(followUp?'这次只请发图人确认是哪张。':'这次只需问发图人要这张的全图。省去人数、画面细节以及对先前发言的转述。'):'改稿时只保留能核实的部分。不要重写原话里表示程度的词。');
 };
 const reply=await checkSourcedDraft(chat,draft,call,review,correct);
 return {...reply,photoRelation:reply.withheld?undefined:unresolved?'unsure':relation};
}
