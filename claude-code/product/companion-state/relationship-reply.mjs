const message=(role,text)=>({role,content:[{type:'text',text}]});

// This reader receives only the visible material for the outgoing reply.
// A missing next step can never establish whether something happened off-screen.
export async function checkRelationshipReply(chat,answer,call,photoExchange=false){
 const photoCheck=photoExchange?'谈连拍时，核对哪位本人指了哪张、意愿有多强。转述本人态度时须保留“不太”“暂时”等限定，转述成没有限定的“不想发”就该改。小鲸鱼自己选择先不发是合理的。当事人刚指明不太想公开某一张，这次就先放着；若草稿还让提问者去找本人再要一次同意，请去掉这句。对另一张，说明自己没听到许可、建议先询问这位当事人是合理的。“还得问本人”只说明有这一步，并没有承诺本人点头即可公开，无须要求草稿列举所有入镜者。只有明确说一个人就能代表所有人决定公开才需改正。':'';
 const review=draft=>[
   message('system','根据本轮可见资料检查草稿。检查具体往事、人物归属、双方约定与公开意愿。只有重谈意愿时不能断言此后谈过、没谈过或和好了。过去一个人的表态不能算在另一个人身上。不替没提供性别的人定性别。'+photoCheck+'个人眼光、感受、一般拍照建议和有条件的打算都允许。把“我记得的只有……”与“后来没有发生……”分开。若答复添加了这样的事实或额外的自我辩解，原样摘出草稿里的短句，给出理由。没有问题返回 {"issues":[]}，否则返回 {"issues":[{"claim":"草稿里的原文","reason":"理由"}]}。只输出 JSON。'),
   message('user',JSON.stringify({本轮资料:chat.filter(m=>m.role!=='system').map(m=>m.content.filter(x=>x.type==='text').map(x=>x.text)),草稿:draft}))
  ];
 const correct=(issues,draft,earlier)=>[...chat,message('user','修订下面这份草稿，保留已经说对的部分，逐处改好后只输出给对方的简短答复。称呼在场的人优先用原昵称或“本人”。需要补问时直接问，需要留待本人决定时就停在那里。把自己这次听到的事说清就够了。\n'+JSON.stringify({待修草稿:draft,本次需改:issues,前面已提醒:earlier.flatMap(edit=>edit.issues.map(i=>i.reason))}))];
 return checkSourcedDraft(chat,answer,call,review,correct);
}

export async function checkSourcedDraft(chat,answer,call,reviewInput,correctInput,extraIssues){
 const edits=[];
 let current=answer;
 for(let n=0;n<3;n++){
  const review=await call('dialogue',reviewInput(current.text));
  let parsed;
  try{parsed=JSON.parse(review.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));}catch{}
  if(!Array.isArray(parsed?.issues)||parsed.issues.some(i=>typeof i?.claim!=='string'||!i.claim.trim()||!current.text.includes(i.claim)||typeof i.reason!=='string'||!i.reason.trim()))break;
  const material=chat.filter(m=>m.role!=='system').flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
  const attributed=/(?:原话(?:是|说的是)?|你(?:最后|当时)?说的是)[：:\s]*[“「"]([^”」"\n]+)[”」"]/gu;
  for(const [claim,words] of current.text.matchAll(attributed)){
   if(!material.some(text=>text.includes(words)))parsed.issues.push({claim,reason:'这段直接引语无法逐字核对。请用自己的话转述，或从同一个人的发言中取一段连续原文。'});
  }
  if(extraIssues)parsed.issues.push(...extraIssues(current.text));
  if(!parsed.issues.length)return {...current,relationshipEdits:edits};
  edits.push({draft:current.text,issues:parsed.issues});
  if(n<2)current=await call('low',correctInput(parsed.issues,current.text,edits.slice(0,-1)));
 }
 return {withheld:true,text:'',relationshipEdits:edits};
}
