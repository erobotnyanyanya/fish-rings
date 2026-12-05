// Local manual initialization; imported text is rendered as data, never executed.
(()=>{
let plan=null,profile=null,publishedPortrait=[],chosenFiles=[],selectionControls=[],previewDirty=true,formDirty=false;
const fields=['name','role','relationship','principles','voice'];
const names={name:'名称',role:'角色',relationship:'关系起点',principles:'核心原则',voice:'表达偏好'};
window.initUnsaved=false;
const labelKinds={role_card:'角色卡/设定',old_chat:'指定的旧聊天',old_memory:'旧记忆/总结',reference:'参考资料',owner_words:'本人原话（交流画像专用）'};
function changed(){formDirty=true;window.initUnsaved=true;previewDirty=true;$('initConfirm').checked=false;sync();}
function selectionChanged(){previewDirty=true;window.initUnsaved=true;$('initConfirm').checked=false;sync();}
function sync(){ $('initPreview').disabled=busy||!plan||formDirty||plan.status==='published'||plan.status==='unavailable';$('initPublish').disabled=busy||!plan?.preview||previewDirty||formDirty||!$('initConfirm').checked||plan.status==='published';}
window.syncInitButtons=sync;
function identity(){return Object.fromEntries(fields.map(f=>[f,$('init-'+f).value]));}
function showProfile(){const box=$('initProfile');box.replaceChildren();if(profile?.status==='ready'){box.append(el('strong','当前已发布身份：'+profile.profile.fields.name),el('p','已发布到本机记忆树。','muted'));}else box.append(el('p',profile?.status==='empty'?'尚未发布伙伴档案。':'当前身份来源不可用或待修订，请先核对。','muted'));if(publishedPortrait.length){box.append(el('h3','主人已采用的交流偏好'));showPortrait(box,publishedPortrait);}}
// Fixed byte windows keep random access cheap. Snap both adjoining boundaries
// to the same UTF-8 character, including when a character spans four bytes.
const pageBytes=8192;
async function windowAt(file,index,count=1){
 const boundary=async pos=>{
  if(pos<=0||pos>=file.size)return Math.min(Math.max(pos,0),file.size);
  const head=new Uint8Array(await file.slice(pos,pos+4).arrayBuffer());
  let n=0;while(n<head.length&&(head[n]&192)===128)n++;
  if(n===4)throw Error('请使用 UTF-8 编码的资料。');return pos+n;
 };
 const startByte=await boundary(index*pageBytes),endByte=await boundary((index+count)*pageBytes);
 const bytes=new Uint8Array(await file.slice(startByte,endByte).arrayBuffer());
 let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw Error('请使用 UTF-8 编码的资料。');}
 return {text,bytes,range:{fileBytes:file.size,startByte,endByte}};
}
function slicePicker(row,f){
 const nav=el('div',undefined,'actions'),hint=el('small'),prev=el('button','前一段'),next=el('button','后一段'),preview=el('pre',undefined,'raw');
 const search=el('input'),find=el('button','向后找原文'),cancel=el('button','停止查找');
 search.setAttribute('aria-label','在大文件中查找');search.placeholder='输入原话';search.maxLength=180;
 const total=Math.ceil(f.size/pageBytes);let ticket=0;
 nav.append(prev,next,search,find,cancel);row.append(hint,nav,preview);
 async function draw(){
  const serial=++ticket,index=f.window??0;
  prev.disabled=index===0;next.disabled=index>=total-1;cancel.hidden=true;
  hint.textContent='第 '+(index+1)+(f.windowCount===2?'–'+(index+2):'')+' / '+total+' 段。准备时只取选定范围。';
  try{const part=await windowAt(f.file,index,f.windowCount??1);if(serial===ticket&&row.isConnected)preview.textContent=part.text.slice(0,450);}
  catch(e){if(serial===ticket)preview.textContent=window.FishWorkspace.errorMessage(e.message);}
 }
 function choose(i,count=1){f.window=i;f.windowCount=count;changed();return draw();}
 prev.onclick=()=>choose(Math.max(0,(f.window??0)-1));next.onclick=()=>choose(Math.min(total-1,(f.window??0)+1));
 cancel.onclick=()=>{void draw();};
 find.onclick=async()=>{
  const query=search.value.trim();if(!query)return;
  const serial=++ticket;cancel.hidden=false;let tail='';
  try{for(let i=f.window??0;i<total;i++){
   if(ticket!==serial||!row.isConnected)return;
   const part=await windowAt(f.file,i);if(ticket!==serial||!row.isConnected)return;
   const joined=tail+part.text,at=joined.indexOf(query);
   if(at!==-1){const spans=at<tail.length;await choose(spans?i-1:i,spans?2:1);if(ticket!==serial+1||!row.isConnected)return;if(spans)hint.textContent+=' 这句话跨段，已一并选取前后两段。';
    preview.textContent=joined.slice(Math.max(0,at-80),at+query.length+150);return;}
   tail=query.length>1?joined.slice(1-query.length):'';
   if(i%20===0)hint.textContent='已查到第 '+(i+1)+' / '+total+' 段。';
  }hint.textContent='从当前段到文件末尾没有找到这句原话。';}
  catch(e){if(ticket===serial)hint.textContent=window.FishWorkspace.errorMessage(e.message);}
  finally{if(ticket===serial)cancel.hidden=true;}
 };
 void draw();
}
function showFiles(){const list=$('initFilesList');list.replaceChildren();for(const [i,f] of chosenFiles.entries()){const row=el('div',undefined,'record');row.append(el('strong',f.name),el('span',' · '+f.size+' 字节','muted'));const select=el('select');select.setAttribute('aria-label','资料类型：'+f.name);for(const [v,label] of Object.entries(labelKinds)){const o=el('option',label);o.value=v;select.append(o);}select.value=f.kind;select.onchange=()=>{f.kind=select.value;changed();};const remove=el('button','移除这份选择','secondary small');remove.onclick=()=>{chosenFiles.splice(i,1);changed();showFiles();};row.append(select,remove);list.append(row);if(f.file&&f.size>65536)slicePicker(row,f);else if(f.range)row.append(el('small','上次选择的节选 · 字节 '+f.range.startByte+' 至 '+(f.range.endByte-1)));}if(!chosenFiles.length)list.append(el('p','未选择旧资料；可以只建立伙伴档案。','muted'));}
function showPortrait(box,items){
 for(const item of items){const card=el('article',undefined,'record');card.append(el('strong',(item.scene==='qq'?'QQ 私聊 · ':item.scene==='discussion'?'工作台 · ':'')+item.advice),el('blockquote',item.quote),el('small',item.name+' · 片段所在文件第 '+item.line+' 行（若导入节选则为节选内行号）'));box.append(card);}
}
function renderPlan(){const box=$('initCandidates');box.replaceChildren();selectionControls=[];if(!plan)return;
 if(plan.status==='published'){box.append(el('p','这次初始化已发布到第 '+plan.receipt.generation+' 版。重复点击不会重复导入。'));$('initFinalPreview').replaceChildren();return;}
 if(plan.status==='unavailable'){box.append(el('p',plan.message));return;}
 box.append(el('p','以下按原文段落拆分，没有模型总结，也未确认内容真实。勾选想保留的片段，可手工编辑；未勾选的文件不会进入原件库。','muted'));
 const selected=el('p');selected.setAttribute('aria-live','polite');box.append(selected);
 const savedById=new Map((plan.preview?.items??[]).map(item=>[item.chunkId,item]));
 const count=()=>selectionControls.filter(item=>item.chosen).length;
 const countLabel=()=>{selected.textContent='已选 '+count()+' / 40 个片段';};
 for(const doc of plan.documents){
  const section=el('details',undefined,'init-doc');
  section.append(el('summary',doc.name+' · '+labelKinds[doc.kind]+' · '+doc.chunks.length+' 个片段'));
  const models=doc.chunks.map((chunk,i)=>{
   const saved=savedById.get(chunk.id);
   return {chunk,kind:doc.kind,index:i+1,chosen:!!saved,title:saved?.title??doc.name+' · 片段 '+(i+1),
    topic:saved?.topic??(doc.kind==='role_card'?'身份/设定参考':doc.kind==='old_memory'?'导入/旧总结':'导入/待整理'),text:saved?.text??chunk.text};
  });
  selectionControls.push(...models);
  const filter=el('input');filter.type='search';filter.setAttribute('aria-label','在 '+doc.name+' 中查找文字');
  const label=el('label','按原文找片段');label.append(filter);
  const cards=el('div'),nav=el('div',undefined,'actions'),prev=el('button','上一页'),next=el('button','下一页'),pageLabel=el('span');
  const select=el('button','选中本页'),clear=el('button','取消选中本页');
  nav.append(prev,pageLabel,next,select,clear);section.append(label,nav,cards);box.append(section);
  let page=0;
  function visible(){const q=filter.value.trim().toLocaleLowerCase();return models.filter(m=>!q||m.chunk.text.toLocaleLowerCase().includes(q));}
  function draw(){
   const all=visible(),total=Math.ceil(all.length/10);
   page=Math.max(0,Math.min(page,total-1));prev.hidden=page===0;next.hidden=page+1>=total;
   select.hidden=clear.hidden=!all.length;pageLabel.textContent=total?'第 '+(page+1)+' / '+total+' 页':'没有找到这段文字';
   cards.replaceChildren();
   for(const m of all.slice(page*10,page*10+10)){
    const {chunk,index}=m,card=el('div',undefined,'record'),choose=el('input');choose.type='checkbox';choose.checked=m.chosen;
    choose.setAttribute('aria-label','选入 '+doc.name+' 片段 '+index);
    const line=el('label',undefined,'checkline');line.append(choose,el('span','片段 '+index+' · 第 '+chunk.startLine+'–'+chunk.endLine+' 行'));
    card.append(line,el('pre',chunk.text,'init-excerpt'));const inputs=el('div');inputs.hidden=!m.chosen;
    for(const [key,caption,tag,max] of [['title','候选标题','input',150],['topic','主题','input',160],['text','准备记住的内容','textarea',8000]]){
     if(doc.kind==='owner_words')continue;
     const field=el(tag),label=el('label',caption);field.value=m[key];field.maxLength=max;
     field.setAttribute('aria-label',caption+' '+doc.name+' '+index);label.append(field);inputs.append(label);
     field.oninput=()=>{m[key]=field.value;selectionChanged();};
    }
    choose.onchange=()=>{
     if(choose.checked&&count()>=40){choose.checked=false;notice('这批已经选了 40 段，请先取消一段。',true);return;}
     m.chosen=choose.checked;inputs.hidden=!m.chosen;selectionChanged();countLabel();
    };
    card.append(inputs);cards.append(card);
   }
  }
  function mark(value){
   const items=visible().slice(page*10,page*10+10);
   if(value&&count()+items.filter(m=>!m.chosen).length>40){notice('选中整页会超过 40 段。可以逐段勾选。',true);return;}
   for(const m of items)m.chosen=value;
   selectionChanged();countLabel();draw();
  }
  filter.oninput=()=>{page=0;draw();};prev.onclick=()=>{page--;draw();};next.onclick=()=>{page++;draw();};
  select.onclick=()=>mark(true);clear.onclick=()=>mark(false);draw();
 }
 countLabel();showPreview();
}
function showPreview(){const box=$('initFinalPreview');box.replaceChildren();if(!plan?.preview)return;const p=plan.preview;box.append(el('h3','确认前预览'),el('p','将发布 1 份伙伴档案、'+p.items.filter(i=>i.source.kind!=='owner_words').length+' 条选中记忆；导入 '+p.selectedDocumentCount+' 份来源（大文件仅保存所选段）。未选入 '+p.ignoredDocumentCount+' 份资料。'));
 const identity=el('article',undefined,'record');for(const f of fields)identity.append(el('p',names[f]+'：'+p.identity[f],'raw'));box.append(identity);
 if(p.portrait){box.append(el('h3','这次将采用的交流建议'),el('p',p.portrait.mode==='clear'?'确认后清空。':p.portrait.items.length?(p.portrait.modelCalled?'模型阅读':'本机辨认')+' · 仅用于与主人的私聊。':'没有找到依据充分的偏好。确认后这份画像将为空。'));showPortrait(box,p.portrait.items.map(i=>({...i,scene:p.portrait.scene})));}
 for(const n of p.items.filter(i=>i.source.kind!=='owner_words')){const card=el('article',undefined,'record');card.append(el('h3',n.title),el('p',n.topic+' · '+n.transformation,'muted'),el('p',n.text,'raw'),el('p','出处：'+n.source.name+(n.source.range?'（文件字节 '+n.source.range.startByte+' 至 '+(n.source.range.endByte-1)+' 的节选）':'')+'，段内第 '+n.source.startLine+'–'+n.source.endLine+' 行 · '+labelKinds[n.source.kind],'muted'));box.append(card);}
 box.append(el('p','发布只进入本机记忆树。它不会修改 QQ 桥人设、启动 DSH 插件、调用模型或发送消息。','muted'));
}
async function load(){const r=await api('init/state');profile=r.profile;plan=r.plan;publishedPortrait=r.portrait??[];$('initPortraitMode').value=plan?.preview?.portrait?.mode??'local';$('initPortraitScene').value=plan?.preview?.portrait?.scene??'discussion';showProfile();if(plan?.identity){for(const f of fields)$('init-'+f).value=plan.identity[f];chosenFiles=plan.documents.map(d=>({name:d.name,kind:d.kind,size:d.bytes,bytesBase64:d.bytesBase64,range:d.range}));showFiles();formDirty=false;previewDirty=!plan.preview;renderPlan();}else {if(profile?.status==='ready')for(const f of fields)$('init-'+f).value=profile.profile.fields[f];chosenFiles=[];showFiles();formDirty=false;previewDirty=true;$('initConfirm').checked=false;if(plan)renderPlan();}sync();}
$('initPortraitMode').onchange=selectionChanged;
$('initPortraitScene').onchange=selectionChanged;
$('initFiles').onchange=()=>{const files=[...$('initFiles').files];if(files.length+chosenFiles.length>4){notice('一次最多选择 4 份资料。',true);return;}for(const f of files){chosenFiles.push({name:f.name,size:f.size,kind:'reference',file:f});}changed();showFiles();};
for(const f of fields)$('init-'+f).oninput=changed;
$('initPrepare').onclick=()=>task(async()=>{const files=[];for(const f of chosenFiles){let base64=f.bytesBase64,range=f.range;if(!base64){const part=f.size>65536?await windowAt(f.file,f.window??0,f.windowCount??1):null;const bytes=part?part.bytes:new Uint8Array(await f.file.arrayBuffer());range=part?.range;let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);base64=btoa(binary);}files.push({name:f.name,kind:f.kind,bytesBase64:base64,...(range?{range}:{})});}
 const now=await api('state',{includeEntries:false});plan=await api('init/prepare',{identity:identity(),files,baseSnapshotId:now.current?.snapshotId??null,expectedPlanId:plan?.id??null});formDirty=false;previewDirty=true;window.initUnsaved=false;renderPlan();notice('资料已在本机暂存。请展开文件、勾选片段，然后预览要保存的内容。');});
$('initPreview').onclick=()=>task(async()=>{const selections=selectionControls.filter(x=>x.chosen).map(x=>({chunkId:x.chunk.id,title:x.title,topic:x.topic,text:x.text===x.chunk.text.replace(/\r\n?/g,'\n')?x.chunk.text:x.text}));plan=await api('init/preview',{planId:plan.id,selections,portraitMode:$('initPortraitMode').value,portraitScene:$('initPortraitScene').value});previewDirty=false;window.initUnsaved=false;$('initConfirm').checked=false;showPreview();notice('预览已保存。检查身份、选中内容和出处，确认后才会发布。');});
$('initConfirm').onchange=sync;
$('initPublish').onclick=()=>task(async()=>{await api('init/publish',{planId:plan.id,previewHash:plan.preview.hash,confirmed:$('initConfirm').checked});window.initUnsaved=false;formDirty=false;previewDirty=true;await load();await refresh(false);notice('初始化已发布到本机记忆树。可以按主题找回，并点开核对导入原件。已确认的交流建议可在主人的私聊中使用。');});
window.addEventListener('beforeunload',e=>{if(window.initUnsaved){e.preventDefault();e.returnValue='';}});
// Initial state is read-only and names only previously selected local plans.
load().catch(e=>notice(e.message,true));
})();
