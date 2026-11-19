// Local manual initialization; imported text is rendered as data, never executed.
(()=>{
let plan=null,profile=null,chosenFiles=[],selectionControls=[],previewDirty=true,formDirty=false;
const fields=['name','role','relationship','principles','voice'];
const names={name:'名称',role:'角色',relationship:'关系起点',principles:'核心原则',voice:'表达偏好'};
window.initUnsaved=false;
const labelKinds={role_card:'角色卡/设定',old_chat:'指定的旧聊天',old_memory:'旧记忆/总结',reference:'参考资料'};
function changed(){formDirty=true;window.initUnsaved=true;previewDirty=true;$('initConfirm').checked=false;sync();}
function selectionChanged(){previewDirty=true;window.initUnsaved=true;$('initConfirm').checked=false;sync();}
function sync(){ $('initPreview').disabled=busy||!plan||formDirty||plan.status==='published'||plan.status==='unavailable';$('initPublish').disabled=busy||!plan?.preview||previewDirty||formDirty||!$('initConfirm').checked||plan.status==='published';}
window.syncInitButtons=sync;
function identity(){return Object.fromEntries(fields.map(f=>[f,$('init-'+f).value]));}
function showProfile(){const box=$('initProfile');box.replaceChildren();if(profile?.status==='ready'){box.append(el('strong','当前已发布身份：'+profile.profile.fields.name),el('p','本机已发布，尚未注入 DSH 或任何模型。','muted'));}else box.append(el('p',profile?.status==='empty'?'尚未发布初始身份。':'当前身份来源不可用或待修订，请先核对。','muted'));}
function showFiles(){const list=$('initFilesList');list.replaceChildren();for(const [i,f] of chosenFiles.entries()){const row=el('div',undefined,'record');row.append(el('strong',f.name),el('span',' · '+f.size+' 字节','muted'));const select=el('select');select.setAttribute('aria-label','资料类型：'+f.name);for(const [v,label] of Object.entries(labelKinds)){const o=el('option',label);o.value=v;select.append(o);}select.value=f.kind;select.onchange=()=>{f.kind=select.value;changed();};const remove=el('button','移除这份选择','secondary small');remove.onclick=()=>{chosenFiles.splice(i,1);changed();showFiles();};row.append(select,remove);list.append(row);}if(!chosenFiles.length)list.append(el('p','未选择旧资料；可以只建立初始身份。','muted'));}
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
   return {chunk,index:i+1,chosen:!!saved,title:saved?.title??doc.name+' · 片段 '+(i+1),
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
function showPreview(){const box=$('initFinalPreview');box.replaceChildren();if(!plan?.preview)return;const p=plan.preview;box.append(el('h3','确认前预览'),el('p','将发布 1 份初始身份、'+p.items.length+' 条选中记忆；导入 '+p.selectedDocumentCount+' 份完整原件。未选入 '+p.ignoredDocumentCount+' 份资料。'));
 const identity=el('article',undefined,'record');for(const f of fields)identity.append(el('p',names[f]+'：'+p.identity[f],'raw'));box.append(identity);
 for(const n of p.items){const card=el('article',undefined,'record');card.append(el('h3',n.title),el('p',n.topic+' · '+n.transformation,'muted'),el('p',n.text,'raw'),el('p','出处：'+n.source.name+'，第 '+n.source.startLine+'–'+n.source.endLine+' 行 · '+labelKinds[n.source.kind],'muted'));box.append(card);}
 box.append(el('p','发布只进入本机记忆树。它不会修改 QQ 桥人设、启动 DSH 插件、调用模型或发送消息。','muted'));
}
async function load(){const r=await api('init/state');profile=r.profile;plan=r.plan;showProfile();if(plan?.identity){for(const f of fields)$('init-'+f).value=plan.identity[f];chosenFiles=plan.documents.map(d=>({name:d.name,kind:d.kind,size:d.bytes,bytesBase64:d.bytesBase64}));showFiles();formDirty=false;previewDirty=!plan.preview;renderPlan();}else {if(profile?.status==='ready')for(const f of fields)$('init-'+f).value=profile.profile.fields[f];chosenFiles=[];showFiles();formDirty=false;previewDirty=true;$('initConfirm').checked=false;if(plan)renderPlan();}sync();}
$('initFiles').onchange=()=>{const files=[...$('initFiles').files];if(files.length+chosenFiles.length>4){notice('一次最多选择 4 份资料。',true);return;}for(const f of files){chosenFiles.push({name:f.name,size:f.size,kind:'reference',file:f});}changed();showFiles();};
for(const f of fields)$('init-'+f).oninput=changed;
$('initPrepare').onclick=()=>task(async()=>{if(chosenFiles.some(f=>f.size>65536))throw Error('每份资料最多 64 KB，请先拆分。');const files=[];for(const f of chosenFiles){let base64=f.bytesBase64;if(!base64){const bytes=new Uint8Array(await f.file.arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);base64=btoa(binary);}files.push({name:f.name,kind:f.kind,bytesBase64:base64});}
 const now=await api('state',{includeEntries:false});plan=await api('init/prepare',{identity:identity(),files,baseSnapshotId:now.current?.snapshotId??null,expectedPlanId:plan?.id??null});formDirty=false;previewDirty=true;window.initUnsaved=false;renderPlan();notice('资料已在本机暂存。请展开文件、勾选片段，然后生成确认前预览。');});
$('initPreview').onclick=()=>task(async()=>{const selections=selectionControls.filter(x=>x.chosen).map(x=>({chunkId:x.chunk.id,title:x.title,topic:x.topic,text:x.text===x.chunk.text.replace(/\r\n?/g,'\n')?x.chunk.text:x.text}));plan=await api('init/preview',{planId:plan.id,selections});previewDirty=false;window.initUnsaved=false;$('initConfirm').checked=false;showPreview();notice('预览已保存。检查身份、选中内容和出处，确认后才会发布。');});
$('initConfirm').onchange=sync;
$('initPublish').onclick=()=>task(async()=>{await api('init/publish',{planId:plan.id,previewHash:plan.preview.hash,confirmed:$('initConfirm').checked});window.initUnsaved=false;formDirty=false;previewDirty=true;await load();await refresh(false);notice('初始化已发布到本机记忆树。可以按主题找回，并点开核对导入原件。尚未接入 DSH 或真实模型。');});
window.addEventListener('beforeunload',e=>{if(window.initUnsaved){e.preventDefault();e.returnValue='';}});
// Initial state is read-only and names only previously selected local plans.
load().catch(e=>notice(e.message,true));
})();
