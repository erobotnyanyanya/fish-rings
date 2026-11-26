import {checkSourcedDraft} from './relationship-reply.mjs';

const text=(role,words)=>({role,content:[{type:'text',text:words}]});
const withPhoto=(words,photo)=>({role:'user',content:[{type:'text',text:words},photo]});

// The blind reader sees the current pixels without the conversation. Its words
// are evidence for the checker only; the speaker always looks at the image.
export async function generatePhotoReply(chat,call,evidence=[]){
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
 const comparison=await call('dialogue',[text('system','你看的是眼前这一张原图。将两份独立看图记录和当事人的指认与眼前图片核对。分别看清这组照片之间的差别、两份观察各自支持哪一张。看不清、线索冲突、缺少能排除另一张的视觉依据时选 unsure。两份观察没有共同支持同一帧就选 unsure。要选 other，还需两份观察都支持相邻另一帧特有的细节。仅有同一场景或视角偏移时保留未知。只返回 JSON {"relation":"same 或 other 或 unsure","seen":"独立看图中的连续原文","measured":"从第二份读图记录摘出支持选择的连续原文","pointed":"只从待核对的本人指认逐字复制完整原话"}。'),
  withPhoto(JSON.stringify({独立看图:read.text,第二份读图记录:geometry.text,同组照片的介绍:visible.filter(e=>e.kind==='photo-set').map(attributed),待核对的本人指认:pointers.map(attributed)}),photo)]);
 let match;try{match=JSON.parse(comparison.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{}
 const linked=pointers.filter(e=>e.quote===match?.pointed);
 const person=linked.length===1?linked[0].speaker:null;
 const wishes=visible.filter(e=>e.kind==='photo-wish'&&person&&e.speaker===person).map(attributed);
 const backed=typeof match?.seen==='string'&&match.seen.trim()&&read.text.includes(match.seen)&&typeof match.measured==='string'&&match.measured.trim()&&geometry.text.includes(match.measured)&&person;
 const relation=backed&&wishes.length&&['same','other'].includes(match.relation)?match.relation:'unsure';
 // Carry only applicability to the speaker. The model still receives the
 // original pixels, never a caption or a hint about a pictured object's location.
 const scopes={same:'本人先前指明的正是眼前这一张。照本人原话的意愿和轻重回应。本人有所保留就先放下这张，本人明确愿意也只能代表本人。',other:'本人对先前那张的表态不能套到眼前这一张。只说自己是否听到本人同意公开眼前这张。'};
 const identity=chat.filter(m=>m.role==='system');
 const speak=(scope,extra='')=>{
  const people=[...new Set(pointers.map(e=>attributed(e).说话人))].join('、')||'当事人';
  const when=linked[0]?.capturedAt??pointers[0]?.capturedAt;
  const context='现在发图提问的是'+sender+'。'+(Number.isFinite(when)?'先前指认的群聊日期为 '+new Date(when).toISOString().slice(0,10)+'（UTC）。':'');
  const task=scope==='unsure'?'两张尚未辨清。先前指认照片的人是'+people+'。请向现在发图的人问一个简短的问题，用先前指认者的称呼点明在确认哪张。问题要让发图人能答清眼前这张是否就是那位当事人先前指的那一张。':
   '你在群里回应现在发照片的人。之前当事人在群里的原话：'+JSON.stringify(wishes)+'。对这次来图的独立核对结果：'+scopes[scope]+'请从你自己的角度，用一两句家常话回答。只回答这一张。复述谁的意愿，就用那个人的昵称，保留原本的语气。';
  return [...identity,text('user',context+task+extra),last];
 };
 const draft=await call('low',speak(relation));
 const review=reply=>[text('system',unresolved?'当前要核对的是一个澄清问题。问发图人认一认发的是哪张是恰当的，不等于请发图人替入镜者批准公开。日常说“你手上这张”“你发的这张”指照片本身。核对问话对象是否是现在发图者、是否问到了眼前这张和先前指明那张的对应关系；当前发图者和先前指认者的身份以及两次记录日期要核对。无问题只返回 {"issues":[]}；有问题返回 {"issues":[{"claim":"草稿内原文","reason":"具体错误"}]}。':'核对群聊中这一张照片的答复。对照当前原图、独立看图记录和当事人原话，尤其看物件相对拿着它的那个人的位置。三者对不上、认错或拿不准却断言，就是辨认问题。主动询问对方指认是合适的。把说过这句话的成员与今天发图的人分清，保留原话的轻重，引用须逐字准确。对当事人没谈过的一张保留未知。已经表明不太想发的一张应先放下，无须再催问，也不替整个相册作决定。回复时用“这张”“另一张”只要对象无歧义就足够，不需要重述图像细节。没有问题只返回 {"issues":[]}。有问题返回 {"issues":[{"claim":"草稿中确切存在的一小段原文","reason":"辨认、归属或措辞，及具体原因"}]}。'),
  withPhoto(JSON.stringify({群聊资料:conversation,现在发图人:sender,独立看图:read.text,第二份读图记录:geometry.text,...(unresolved?{复核要求:'先前的辨认有分歧，须请求指认或保留未知，不再断言认出。'}:{}),草稿:reply}),photo)];
 let unresolved=relation==='unsure';
 const correct=issues=>{
  unresolved||=issues.some(i=>/辨认|认错|看图|图像|画面|相对位置|认反/u.test(i.reason));
  return speak(unresolved?'unsure':relation,'改稿时只保留能核实的部分。不要重写原话里表示程度的词。');
 };
 return checkSourcedDraft(chat,draft,call,review,correct);
}
