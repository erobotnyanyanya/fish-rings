const feelings=['日常','开心','伤心','生气','紧张','失望','五味杂陈'];
const physical=/放下(?:了)?(?:手里|手中|手上)?(?:的)?(?:相机|杯子|画笔|照片|节目单|手机)|把(?:相机|杯子|画笔|照片|节目单|手机)放下/u;
const ask=/[？?]|吗[。！!]?$/u;
const selfFeeling=/难过|开心|高兴|生气|紧张|失望|挂念|平静|说不清|闷|轻松|释怀|在意|介意|低落|难受|五味杂陈/u;

export function classifyUtterance(text){
 const line=String(text??'').trim();
 if(!line)return '空';
 if(physical.test(line)&&!/心里|心情/u.test(line))return '放下实物';
 if(ask.test(line))return '追问';
 if(selfFeeling.test(line))return '心情自述';
 return '普通发言';
}

function who(role){
 if(role==='assistant')return '小鲸鱼';
 if(role==='user')return '主人';
 return '未知';
}

export function moodBoard({view=null,expression=null,lines=[],notes=[],query=''}={}){
 const grouped=new Map();
 for(const line of lines){
  if(typeof line?.text!=='string'||!line.text.trim())continue;
  const day=line.when??'未标日期';
  const item={谁:who(line.role),原话:line.text.slice(0,460),类别:classifyUtterance(line.text)};
  const bucket=grouped.get(day)??[];
  bucket.push(item);
  grouped.set(day,bucket);
 }
 const 按天=[...grouped].map(([日期,发言])=>({
  日期,
  可作心情依据:发言.filter(item=>item.谁==='小鲸鱼'&&item.类别==='心情自述').map(item=>item.原话),
  不能当成心情:发言.filter(item=>item.类别==='追问'||item.类别==='放下实物').map(item=>({原话:item.原话,原因:item.类别==='追问'?'问句不是心情决定':'放下实物不是释怀'})),
  主人原话:发言.filter(item=>item.谁==='主人').map(item=>item.原话),
  发言
 }));
 const asked=[...String(query??'').matchAll(/今天|昨天|前天|\d+天前/gu)].map(item=>item[0]);
 const 指定日=asked.length?按天.filter(day=>asked.some(word=>day.日期.includes(word)||word==='今天'&&day.日期==='未标日期')):[];
 return {
  不调用模型:true,
  不发布:true,
  投影不是新原话:true,
  手记心情:expression?{阶段:expression.phase??null,此刻手记:expression.effect??null,延续:expression.longMood??null}:{开启:false,说明:'手记心情没有开启。下面只使用已经留下的心情事件，不补写。'},
  此刻反应:view?.emotion??null,
  延续心境:view?.mood??null,
  几种感觉:(view?.signals??[]).map(item=>({名称:item.label??item.kind,强度:item.strength})),
  依据:(view?.basis??[]).slice(0,5).map(item=>({说明:item.note??null,来源:item.origin??null,时间:item.createdAt??null,种类:item.kind??null})),
  按天,
  指定日:asked.length?指定日:[],
  指定日说明:asked.length&&!指定日.length?'没有这一天可核对的发言。不要用别的天补。':null,
  自己的心情笔记:notes,
  用法:'此刻反应和延续心境分开说。几种感觉并存就分开说，不要合成一个词。按天引用原话。没有当天原话就说没有。问句和放下实物不要说成心情。投影不是新的原话。自己的笔记不是主人的承诺，也还没发布。'
 };
}

export function checkMoodNote({feeling,body,quote}={}){
 if(!feelings.includes(feeling))return {ok:false,说明:'心情只能是日常、开心、伤心、生气、紧张、失望、五味杂陈。这次没有记下。'};
 if(typeof body!=='string'||!body.trim()||body.length>500)return {ok:false,说明:'用自己的话写下这次心情，最多 500 字。这次没有记下。'};
 if(typeof quote!=='string'||!quote.trim()||!body.includes(quote))return {ok:false,说明:'quote 必须是正文里的连续原话。这次没有记下。'};
 const kind=classifyUtterance(quote);
 if(kind==='追问')return {ok:false,说明:'问句不是心情。这次没有记下。'};
 if(kind==='放下实物')return {ok:false,说明:'放下实物不是释怀。这次没有记下。'};
 if(/主人(?:已经)?答应|必须带|不用带/u.test(body))return {ok:false,说明:'这不是主人的承诺，也不是决定。这次没有记下。'};
 return {ok:true,note:{谁:'小鲸鱼',心情:feeling,正文:body.trim(),原话:quote.trim(),不是主人的话:true,未发布:true}};
}
