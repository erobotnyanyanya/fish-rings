let activity=null,historyPath=null;
let browseGroup='',overviewOffset=0;
let calendarState=null;
function originalContains(text,quote){
 if(typeof text!=='string'||!quote)return false;
 if(text.includes(quote))return true;
 try{const turn=JSON.parse(text);return turn?.format==='dsh-observed-turn-v1'&&Array.isArray(turn.dialogue)&&turn.dialogue.some(m=>typeof m.text==='string'&&m.text.includes(quote));}catch{return false;}
}
function shortTitle(title){return title.replace(/^(?:和主人|和群友|群聊|私聊|与主人|主人)\s*[：:]\s*/u,'').trim()||title;}

let graphLimit=250,motionEnabled=!matchMedia('(prefers-reduced-motion: reduce)').matches&&!document.body.classList.contains('motion-paused');
document.body.classList.toggle('motion-paused',!motionEnabled);
let readerRevision=0,historyNext=0,historyLoaded=false,historyBusy=null,historyRows=[],historyDate=null;
const $=id=>document.getElementById(id);let workspace=window.FishWorkspace?.initial??'own',view=null,documents=null,topic='',mode='radial',offset=0,busy=false,selected=null,detailTicket=0;const collapsed=new Set();
let initialVolumes=workspace==='own'&&location.hash!=='#map';
const volumeMode=()=>mode==='volumes'||mode==='volumeFiles';
const isDocumentMode=()=>['archiveGraph','archiveFiles','volumes','volumeFiles'].includes(mode)&&workspace==='own';
const archiveHistory=()=>mode==='archiveGraph'&&documents?.ready&&!documents.onlyPlans;
const documentOptions=()=>({archiveScope:$('documentScope').value,showTopics:$('previewLinks').checked,showStrong:mode==='archiveGraph'&&$('contentLinks').checked});
let archiveDirty=false;
const leaveArchive=()=>!archiveDirty||confirm('这份 Markdown 有未保存的编辑。放下这些改动？');
addEventListener('beforeunload',event=>{if(archiveDirty){event.preventDefault();event.returnValue='';}});
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;if(tag==='button')e.disabled=busy;return e;}
async function api(route,body){const r=await fetch('/api/visual/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace})});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
let eventTimer,eventStatus;
async function eventReview(action=''){
 clearTimeout(eventTimer);
 if(workspace!=='own'||$('importedMapOptions').classList.contains('hidden'))return;
 try{
  const r=await fetch('/api/library/event-preview'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:'{}'});
  const data=await r.json();if(!r.ok)throw Error(data.error);
  if(workspace!=='own')return;
  const completed=eventStatus==='working'&&data.status!=='working';
  eventStatus=data.status;
  $('eventReviewStart').classList.toggle('hidden',['working','preview','incomplete'].includes(data.status));
  $('eventReviewRetry').classList.toggle('hidden',data.status!=='incomplete');
  $('eventReviewStatus').textContent=data.model?
   data.model+' · 已复核 '+data.reviewed+' / '+(data.counts.owner+data.counts.qq)+' 条 · '+data.links+' 条前因后续预览'+
    (data.phase==='verification'&&data.status==='working'?' · 核对两端引文 '+data.verificationReady+' / '+data.verificationBatches+' 批':'')+
    (data.failed?' · '+data.failed+' 批待重试':''):'';
  if(data.status==='working')eventTimer=setTimeout(()=>eventReview(),4000);
  else if(completed)void load();
 }catch(e){$('eventReviewStatus').textContent=window.FishWorkspace.errorMessage(e.message);}
}
function resetDetail(){$('detail').replaceChildren(el('span','原话可核对','chip'),el('h2','点一条记忆，查看原话'),el('p','点图里的记忆名字，就能核对当时怎么说。','muted'));}
function renderOwnerRounds(){
 const box=$('ownerRounds'),state=view?.ownerRounds;
 box.replaceChildren();box.hidden=workspace!=='own'||!state?.remaining;
 if(workspace==='own'&&state?.automatic&&state.total){
  box.hidden=false;
  const status=!state.remaining?'已整理完，历史里只显示实际改动。':state.label==='失败待重试'?'整理遇到问题，稍后自动重试。':state.remaining+' 轮等候自动整理，无需确认。';
  box.append(el('span','主人私聊已收 '+state.total+' 轮 · 已整理 '+state.settled+' 轮'),el('span',status));
  return;
 }
 if(box.hidden)return;
 const origin=view;
 const info=el('span','主人私聊已收 '+state.total+' 轮 · 已整理 '+state.settled+' 轮');
 const pending=state.label==='待预览';
 const after=pending?state.remaining-(state.to-state.from+1):state.remaining;
 const note=el('span',pending?'第 '+state.from+'–'+state.to+' 轮待确认，后面还有 '+after+' 轮。右侧历史只显示已发布的改动。':after+' 轮待整理'+(state.label?' · '+state.label:''));
 box.append(info,note);
 if(state.label&&!pending)return;
 const toggle=el('button',pending?'核对草稿和原话':'整理下一批'),detail=el('div');
 detail.hidden=true;toggle.type='button';toggle.setAttribute('aria-expanded','false');box.append(toggle,detail);
 let working=false;
 async function run(action,id){
  if(working||busy||view!==origin||workspace!=='own')return;
  working=true;toggle.disabled=true;
  try{
   const data=await api('owner-rounds',{action,id,confirm:action==='confirm'});
   if(view!==origin||workspace!=='own')return;
   if(action!=='preview'){await load();return;}
   detail.hidden=false;toggle.textContent='收起';toggle.setAttribute('aria-expanded','true');
   if(!data.id||data.state?.from!==state.from||data.state?.to!==state.to){
    detail.replaceChildren(el('p','草稿或原话已变化，请刷新核对。正式记忆未改。'));return;
   }
   detail.replaceChildren(el('strong','待确认的草稿'));
   for(const text of data.draft)detail.append(el('p',text));
   for(const ref of data.refs)detail.append(el('strong','第 '+ref.index+' 轮原话'+(ref.at?' · '+new Date(ref.at).toLocaleString('zh-CN'):'')),el('blockquote',ref.quote));
   const apply=el('button','确认这一批，写入正式记忆');apply.type='button';
   apply.onclick=()=>run('confirm',data.id);detail.append(apply);
  }catch{
   if(view===origin){detail.hidden=false;detail.replaceChildren(el('p','未能核实处理结果，请刷新查看当前进度。'));}
  }finally{working=false;toggle.disabled=false;}
 }
 toggle.onclick=()=>{
  if(!detail.hidden){detail.replaceChildren();detail.hidden=true;toggle.textContent=pending?'核对草稿和原话':'整理下一批';toggle.setAttribute('aria-expanded','false');}
  else void run(pending?'preview':'next');
 };
}
let reviewingRelations=false;
function relationControl(){
 const channel=view?.ownerRounds?.relationChannel;
 if(!channel||workspace!=='own'||!['all','owner'].includes($('documentScope').value)||mode!=='volumes')return;
 const context=documents.contextPending>0;
 const label=context?'结合上下文找后续':'用模型查找后续';
 const button=el('button',reviewingRelations?'正在核对…':label);
 button.title=context?'按顺序读主人原话，每批最多 8 段、28 句、900 字，使用当前模型 1–2 次。只加线索。':'只比较主人原话。每批最多 8 对，使用当前模型 1–2 次。结果仅作线索。';
 const current=view,box=$('linkSummary');
 button.onclick=async()=>{
  if(busy||reviewingRelations||view!==current||workspace!=='own')return;
  reviewingRelations=true;button.disabled=true;button.textContent='正在核对…';
  try{
   const r=await api('volume-review',{channel,action:context?'context':'relations'});
   if(view!==current||workspace!=='own'||!volumeMode())return;
   reviewingRelations=false;
   if(r.found)$('contentLinks').checked=true;
   if(r.found||context)await load();
   if(workspace==='own'&&volumeMode())box.append(el('span',r.checked?(context?'已读 '+r.checked+' 段、'+r.lines+' 句':'已比较 '+r.checked+' 对')+'，新增 '+r.found+' 条线索':'暂时没有可比较的新原话'));
  }catch{
   if(view===current)box.append(el('span','未完成核对，请稍后重试'));
  }finally{
   reviewingRelations=false;
   const shown=box.querySelector('[data-review-relations]');
   if(shown){shown.disabled=busy;shown.textContent=shown.dataset.reviewRelations;}
  }
 };
 button.dataset.reviewRelations=label;box.append(button);
}
async function load(){
 if(busy||!leaveArchive())return;archiveDirty=false;busy=true;datedHistory.replaceChildren();qqHistory.replaceChildren();const releaseViewId=view?.viewId;view=null;selected=null;detailTicket++;
 $('ownerRounds').hidden=true;$('ownerRounds').replaceChildren();
 for(const e of document.querySelectorAll('button,input,select'))e.disabled=true;
 $('archiveContext').classList.add('hidden');$('archiveRelated').querySelector('div').replaceChildren();
 const graph=$('graph');
 graph.fishCluster?.stop();graph.fishCluster=null;
 graph.inert=true;graph.setAttribute('aria-busy','true');
 graph.replaceChildren();
 for(const id of ['cards','topics','history','historyCalendar','changeBody'])$(id).replaceChildren();
 calendarState=null;
 for(const id of ['previous','next','changeDialog','empty'])$(id).classList.add('hidden');
 activity=null;historyRows=[];historyDate=null;historyPath=null;$('historyDateLabel').textContent='已加载的所有改动';$('clearHistoryDate').classList.add('hidden');$('historyStatus').textContent='';$('olderHistory').classList.add('hidden');$('count').textContent='—';$('version').textContent='—';$('topicCount').textContent='—';$('results').textContent='正在读取…';resetDetail();reader('history');$('status').textContent='正在读取记忆…';
 try{
  const raw={query:$('search').value,related:$('related').checked,topic,group:browseGroup,offset,releaseViewId,includeHistory:false,graphLimit,
   planMode:mode,archiveScope:$('documentScope').value,planSession:$('archiveChat').value,
   similarLinks:$('similarLinks').checked,topicPreview:$('previewLinks').checked,contentPreview:$('contentLinks').checked,
   sourceGroups:$('sourceGroups').checked,contentFocus:$('contentFocus').checked};
  if(workspace==='own'&&(initialVolumes||volumeMode())){
   view=await api('state',{...raw,volumeMode:true,showTopics:raw.topicPreview,showStrong:raw.contentPreview});
   if(volumeMode()||view.volumes?.records>=20){
    documents=view.volumes??{volume:true,items:[],links:[],groups:[],total:0,records:0,books:0,pairs:0};
    documents.ready=true;
    if(!volumeMode())mode='volumes';
   }
   initialVolumes=false;
  }else if(isDocumentMode()){
   [view,documents]=await Promise.all([api('state',{...raw,topic:'',offset:0,graphLimit:50,similarLinks:false,topicPreview:false,contentPreview:false,contentFocus:false}),
                                      readArchive()]);
   if(mode==='archiveGraph'&&view.plans?.links.length){
    documents.onlyPlans=!documents.items.length;
    documents=withPlans(documents);
    documents.ready=true;
    if(documents.onlyPlans){
     if(!documents.hasChats)$('archiveChat').labels[0].hidden=$('archiveChat').hidden=true;
     const recent=documents.items.reduce((latest,n)=>Math.max(latest,n.at??0),0);
     $('archivePeriod').textContent=recent?'最近一次 · '+archiveTime(recent):'';
    }
   }
   if(!documents.ready&&!documents.hasChats){mode='radial';view=await api('state',{...raw,planMode:mode,releaseViewId:view.viewId});}
  }else view=await api('state',raw);
  render();renderOwnerRounds();$('status').textContent='';
 }
 catch(e){graph.replaceChildren();$('status').textContent=window.FishWorkspace.errorMessage(e.message);$('results').textContent='本次没有读到结果，请清空后重新读取。';}
 finally{busy=false;graph.inert=false;graph.removeAttribute('aria-busy');for(const e of document.querySelectorAll('button,input,select'))e.disabled=false;}if(view?.viewId){const key=view.viewId;void showHistory().then(async()=>{if(view?.viewId!==key||historyNext===null)return;try{const rows=await api('activity',{viewId:key});if(view?.viewId===key){activity=rows;renderHistory();}}catch{/* The loaded history and explicit retry remain available. */}});}
}
function reader(which){readerRevision++;$('detailTab').setAttribute('aria-pressed',String(which==='detail'));$('historyTab').setAttribute('aria-pressed',String(which==='history'));$('detail').classList.toggle('hidden',which!=='detail');$('historyPanel').classList.toggle('hidden',which!=='history');}
function originalText(o){try{const v=JSON.parse(o.text);if(v.format==='dsh-observed-turn-v1'&&Array.isArray(v.dialogue)&&v.dialogue.every(m=>['user','assistant'].includes(m.role)&&typeof m.text==='string'))return v.dialogue.map(m=>(m.role==='user'?'你：':v.assistantKind==='recorder_ack'?'记录器回执：':'伙伴当时的回应：')+m.text).join('\n');}catch{}return o.text;}
function render(){const items=view.items,paths=new Set(items.map(i=>i.path));
 const files=isDocumentMode()&&documents?.ready;
 const picker=$('browseGroup'),groups=view.groups??[];
 picker.closest('label').hidden=Boolean(files)||!groups.length;
 picker.replaceChildren(new Option('全部分类',''));
 for(const group of groups){
  const option=new Option(group.family+' · '+group.name+'（'+group.count+'）',group.key);
  option.title=group.method;picker.append(option);
 }
 picker.value=browseGroup;
 $('archiveContext').classList.toggle('hidden',mode!=='archiveGraph'||workspace!=='own');
 $('documentControls').classList.toggle('hidden',!files);
 $('volumeMode').classList.toggle('hidden',workspace!=='own');
 $('contentLinkLabel').textContent=volumeMode()?'关联依据':files?'串联预览':'强关联预览';
 $('rawLimitLabel').classList.toggle('hidden',!!files);
 $('similarLinks').closest('label').classList.toggle('hidden',!!files);
 for(const id of ['archiveGraphMode','archiveFilesMode'])$(id).classList.toggle('hidden',workspace!=='own'||(id==='archiveFilesMode'&&!documents?.bundleId));
 if(files){
  $('importedMapOptions').classList.add('hidden');
  $('contentLinkOption').classList.remove('hidden');$('previewLinkOption').classList.remove('hidden');
  $('linkSummary').textContent=mode==='archiveGraph'?documents.links.length+' 条连线':'';
  $('results').textContent=[documents.total?documents.total+' 份档案':'',documents.noteCount?documents.noteCount+' 条对话记忆':'',documents.planCount?documents.planCount+' 项计划':''].filter(Boolean).join(' · ')||'暂无档案';
  $('count').textContent=view.visibleTotal??0;$('version').textContent=view.generation??'—';
  if(volumeMode()){
   $('results').textContent=documents.records+' 条记忆 · '+documents.books+' 份主题总览 · '+(documents.total-documents.books)+' 章';
   if(view.diagnosticsHidden)$('results').textContent+=' · 已收起 '+view.diagnosticsHidden+' 条系统报错，原件保留';
   $('linkSummary').textContent='金线 '+documents.pairs+' 组关联'+(documents.suggestions?' · 紫色虚线 '+documents.suggestions+' 条模型线索':'')+' · 蓝线为目录 · 青色虚线为共同话题';
   if(documents.contextRows)$('linkSummary').textContent+=' · '+documents.contextRows+' 条可看前后文';
   relationControl();
  }
  $('empty').classList.toggle('hidden',documents.items.length>0);
  $('emptyTitle').textContent='此范围暂无档案';$('emptyText').textContent='可切换到其他查看哪类档案。';
  setMode(mode);renderGraph();historyNext=0;historyLoaded=false;return;
 }
 $('importedMapOptions').classList.toggle('hidden',workspace!=='own'||!view.contentPreview);
 if(workspace==='own'&&view.contentPreview)void eventReview();
 const shown=view.links.filter(e=>paths.has(e.from)&&paths.has(e.to));
 const similar=shown.filter(e=>e.kind==='similar_words').length,preview=shown.filter(e=>e.kind==='preview_topic').length;
 const strong=shown.filter(e=>e.kind==='preview_content').length,counts=[(shown.length-similar-preview-strong)+' 条来源或关联'];
 $('contentLinkOption').classList.toggle('hidden',!view.contentPreview);
 if(view.contentPreview&&$('contentLinks').checked)counts.push(strong+' 条强关联预览');
 $('previewLinkOption').classList.toggle('hidden',!view.topicPreview);
 if(view.topicPreview&&$('previewLinks').checked&&!$('contentFocus').checked)counts.push(preview+' 条主题预览');
 if($('similarLinks').checked)counts.push(similar+' 条词语线索');
 if(view.plans?.links.length)counts.unshift(view.plans.links.length+' 条计划连线');
 $('linkSummary').textContent=counts.join(' · ')+(view.total>items.length?' · 当前范围内':'');$('count').textContent=view.visibleTotal??0;$('topicCount').textContent=view.topics.filter(t=>t.depth===1).length;$('version').textContent=view.generation??'—';$('results').textContent=view.total?`找到 ${view.total} 条 · 当前 ${offset+1}–${offset+items.length} 条`:'还没有符合条件的记忆';
 const topics=$('topics');topics.replaceChildren();for(const t of [{path:'',label:'全部',count:view.visibleTotal??0},...view.topics]){const b=el('button');b.append(el('span',t.label),el('span',String(t.count),'topic-count'));b.className='depth-'+(t.depth??0);b.setAttribute('aria-pressed',String(topic===t.path));b.onclick=()=>{topic=t.path;browseGroup='';offset=0;load();};topics.append(b);}
 $('empty').classList.toggle('hidden',items.length>0);$('emptyTitle').textContent=view.status==='empty'?'第一圈年轮，从这里开始':'没有找到这条记忆';$('emptyText').textContent=view.status==='empty'?'先确认伙伴是谁，再挑选你愿意让它记住的资料。每次发布前都能预览。':'试试更短的关键词，或点“清空”查看全部主题。没有找到，不等于从未发生。';$('previous').classList.toggle('hidden',offset===0);$('next').classList.toggle('hidden',view.nextOffset==null);
 setMode(mode);renderGraph();historyNext=0;historyLoaded=false;$('olderHistory').classList.add('hidden');}

async function showTrail(paths,offset=0){
 const v=view,ticket=++detailTicket,p=$('detail');
 reader('detail');p.replaceChildren(el('p','正在核对沿途的原话…'));
 try{
  const trail=await api('trail',{viewId:v.viewId,paths,offset});
  if(view!==v||ticket!==detailTicket)return;
  p.replaceChildren(el('h2','沿着出处查记忆'));
  for(const step of trail.steps){
   const block=el('section',undefined,'edge-side');block.append(el('h3',step.sides.map(s=>shortTitle(s.title)).join(' → ')),el('p',step.reason));
   for(const s of step.sides){const b=el('button',shortTitle(s.title));b.onclick=()=>showDetail(s.path);block.append(b,el('small',s.label),el('blockquote',s.quote));}
   p.append(block);
  }
  if(paths.length===3){
   p.append(el('p','每一步都有各自的依据。首尾是否在说同一件事，还要看原话。'));
   const b=el('button','返回选择另一条');b.onclick=()=>showTrail(paths.slice(0,2));p.append(b);
  }else{
   p.append(el('h3',trail.choices.length?'接下来可以核对':'没有其他可核对的关联'));
   for(const c of trail.choices){const b=el('button',shortTitle(c.title));b.onclick=()=>showTrail([...paths,c.path]);p.append(b);}
   if(offset){const b=el('button','上一批');b.onclick=()=>showTrail(paths,Math.max(0,offset-12));p.append(b);}
   if(trail.nextOffset!==null){const b=el('button','下一批关联');b.onclick=()=>showTrail(paths,trail.nextOffset);p.append(b);}
  }
 }catch{if(view===v&&ticket===detailTicket)p.replaceChildren(el('p','这条路径已无法核对，请刷新记忆树。'));}
}
async function showEdge(edge,frame=null){
 const v=view;if(!v||busy)return;const ticket=++detailTicket;
 // Keep the inspector in the map when the reader is showing commit history.
 const inMap=frame&&$('historyTab').getAttribute('aria-pressed')==='true';
 const dock=inMap?el('section',undefined,'map-proof'):null;
 frame?.querySelector('.map-proof')?.remove();
 if(dock){dock.setAttribute('aria-label','所选连线的依据');dock.append(el('p','正在核对两端来源…'));frame.append(dock);}
 else{reader('detail');document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';}
 const p=$('detail');p.replaceChildren(el('p','正在核对两端来源…'));
 if(!dock&&innerWidth<=900)p.focus();
 try{const proof=await api('edge',{viewId:v.viewId,from:edge.from,to:edge.to});if(view!==v||ticket!==detailTicket)return;
  const preview=proof.kind==='preview_topic'||proof.kind==='preview_content';
  p.replaceChildren(el('h2',proof.kind==='preview_content'?'强关联预览':preview?'同主题预览':proof.kind==='similar_words'?'为什么用词相近':'这两条为什么有关'),el('p',proof.reason));
  if(!proof.verified&&!preview)p.append(el('p','尚无定论 · 请对照两端原话。','notice'));
  if(dock){
   const pair=el('div',undefined,'proof-pair');
   dock.replaceChildren(pair,el('p',proof.kind==='preview_content'?'强关联预览 · '+proof.reason:proof.verified||preview?proof.reason:'尚无定论 · '+proof.reason));
   for(const side of proof.sides){
    const quote=el('details'),name=el('summary',shortTitle(side.title));
    name.setAttribute('aria-label','原话 · '+side.title);
    quote.append(name,el('blockquote',side.quote||'这里没有可核对的引文。'));
    if(pair.childElementCount){const link=el('span','↔');link.setAttribute('aria-hidden','true');pair.append(link);}
    pair.append(quote);
   }
  }
  for(const side of proof.sides){const block=el('section',undefined,'edge-side'),b=el('button','打开原话：'+side.title);b.onclick=()=>showDetail(side.path);block.append(el('small',side.label),b,el('blockquote',side.quote||'这里没有可核对的引文。'));p.append(block);}
  if(proof.verified)for(const s of proof.sides){
   const other=proof.sides.find(item=>item.path!==s.path);
   const b=el('button','从「'+shortTitle(s.title)+'」再找一步');b.onclick=()=>showTrail([other.path,s.path]);p.append(b);
  }
 }catch{if(view===v&&ticket===detailTicket){const message='这条关系暂时无法核对。请刷新后再试。';p.replaceChildren(el('p',message));if(dock)dock.textContent=message;}}
}
const divider=$('viewDivider'),panes=document.querySelector('.garden-workspace');let ratio=50;
function resizePanes(value){
 ratio=Math.max(30,Math.min(70,Math.round(value)));divider.setAttribute('aria-valuenow',String(ratio));
 panes.style.setProperty('--map-share',ratio+'fr');panes.style.setProperty('--history-share',(100-ratio)+'fr');
 try{localStorage.setItem('fish-pane-share',String(ratio));}catch{}
}
try{resizePanes(Number(localStorage.getItem('fish-pane-share'))||50);}catch{}
if(window.fishNavigate){
 const saved=e=>{if(e.source!==parent||e.data?.nonce!==token||e.data?.type!=='fish-rings-size')return;resizePanes(e.data.value);};
 addEventListener('message',saved);parent.postMessage({type:'fish-rings-size-get',nonce:token},'*');
}
function savePaneSize(){if(window.fishNavigate)parent.postMessage({type:'fish-rings-size-save',nonce:token,value:ratio},'*');}
divider.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();divider.setPointerCapture(e.pointerId);};
divider.onpointermove=e=>{if(!divider.hasPointerCapture(e.pointerId))return;const box=panes.getBoundingClientRect();resizePanes((e.clientX-box.left)/box.width*100);};
divider.onpointerup=e=>{if(divider.hasPointerCapture(e.pointerId))divider.releasePointerCapture(e.pointerId);savePaneSize();};
divider.onkeydown=e=>{const delta={ArrowLeft:-3,ArrowRight:3,Home:30-ratio,End:70-ratio};if(e.key in delta){e.preventDefault();resizePanes(ratio+delta[e.key]);savePaneSize();}};
divider.ondblclick=()=>{resizePanes(50);savePaneSize();};
const historyTime=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'});
function formatTime(t){const d=new Date(t);return Number.isNaN(+d)?'时间未记录':historyTime.format(d);}
function setMode(m){
 mode=m;
 $('volumeMode').setAttribute('aria-pressed',String(m==='volumes'));
 $('archiveGraphMode').setAttribute('aria-pressed',String(m==='archiveGraph'));
 $('archiveFilesMode').setAttribute('aria-pressed',String(m==='archiveFiles'||m==='volumeFiles'));
 $('listMode').setAttribute('aria-pressed',String(m==='list'));
 $('radialMode').setAttribute('aria-pressed',String(m==='radial'));
 $('graphMode').setAttribute('aria-pressed',String(m==='graph'));
 const cards=$('cards');cards.classList.toggle('hidden',!['list','archiveFiles','volumeFiles'].includes(m));
 $('graph').classList.toggle('hidden',['list','archiveFiles','volumeFiles'].includes(m)||!(isDocumentMode()?documents?.items.length:view?.items.length));
 if(m==='archiveFiles'||m==='volumeFiles'){renderArchiveFiles();return;}
 if(m!=='list'||!view||cards.childElementCount)return;
 const fragment=document.createDocumentFragment();
 for(const item of view.items){
  const b=el('button',undefined,'card');
  b.append(el('span',item.kind==='identity'?'伙伴身份':item.topic,'tag'),el('strong',item.title),
   el('span',item.preview,'preview'),el('span',item.status==='ready'?item.sourceCount+' 份原话 · 点开核对 →':'原话已更正，请重新整理','bottom'));
  if(item.recall)b.append(el('small',item.recall.reasons.join('；'),'recall-reason'));
  b.dataset.memoryPath=item.path;b.setAttribute('aria-current',String(item.path===selected));
  b.onclick=()=>showDetail(item.path);fragment.append(b);
 }
 cards.append(fragment);
}
// Only the graph gets a historical marker. The list, search and history
// continue to count the one published version of the plan.
function withPlans(graph){
 const plans=view.plans;
 if(!plans?.links.length)return graph;
 const byPath=new Map(graph.items.map(item=>[item.path,item])),groups=[...graph.groups];
 const current=plans.items.filter(item=>item.planRole==='当前计划');
 for(const item of current)groups.push({key:'timeline:'+item.path,family:'计划',name:item.graphTitle});
 for(const item of plans.items){
  const prior=byPath.get(item.path);
  byPath.set(item.path,{kind:'memory',title:item.graphTitle,...prior,...item,browseGroupKey:'timeline:'+item.planGroup});
 }
 return {...graph,planCount:current.length,items:[...byPath.values()],groups,links:[...plans.links,...graph.links]};
}
function planSelection(id){
 const links=view.plans?.links;
 const link=links?.find(e=>e.from===id)||links?.find(e=>e.to===id);
 if(!link)return false;
 void showPlan(link.proof,id);
 return true;
}
async function showPlan(link,node=null){
 if(busy||!leaveArchive())return;
 archiveDirty=false;
 const v=view,ticket=++detailTicket,p=$('detail');
 selected=node;historyPath=null;
 if(node)renderGraph();
 document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';
 $('graph').querySelector('.map-proof')?.remove();
 reader('detail');p.replaceChildren(el('p','正在核对原话…'));p.scrollTop=0;
 if(innerWidth<=900)p.focus();
 try{
  const proof=await api('edge',{viewId:v.viewId,plan:true,from:link.from,to:link.to});
  if(view!==v||ticket!==detailTicket)return;
  const question=proof.kind==='plan_question';
  const head=el('div',undefined,'plan-head');
  head.append(el('small',question?'追问 · 待确认':'改期 · 当前计划'),el('h2',proof.title),el('p',proof.reason));
  p.replaceChildren(head);
  for(const [i,row] of proof.sources.entries()){
   const block=el('section',undefined,'plan-step');
   block.dataset.role=row.role;
   const meta=el('div',undefined,'plan-meta');
   const label=row.role==='history'?'原约定':row.role==='question'?'待确认':i===1?'改期':'再次改期';
   meta.append(el('strong',label),el('span',[row.speaker,row.at!=null?formatTime(row.at):null].filter(Boolean).join(' · ')));
   const location=el('details'),mid=String(row.messageId??'');
   location.append(el('summary',/^-?\d+$/u.test(mid)?'消息 #'+mid:'查看消息编号'),
    el('p','会话 '+proof.scope),el('p','消息 '+mid),el('p','来源 '+row.sourceId));
   block.append(meta,el('blockquote',row.quote),location);p.append(block);
  }
  const nav=el('div',undefined,'plan-actions');
  for(const other of v.plans.links.filter(e=>e.to===link.to&&e.from!==link.from)){
   const title=v.plans.items.find(row=>row.path===other.from)?.graphTitle;
   const b=el('button',other.kind==='plan_change'?'回看改期':('待确认 · '+title));
   b.onclick=()=>showPlan(other.proof,other.from);nav.append(b);
  }
  if(!archiveHistory()){
   const b=el('button','打开当前记忆');b.onclick=()=>showDetail(link.to);nav.append(b);
  }
  p.append(nav);
 }catch{if(view===v&&ticket===detailTicket)p.replaceChildren(el('p','原话已变更或暂时无法核对，请刷新记忆树。'));}
}
function renderGraph(){
 if(['list','archiveFiles','volumeFiles'].includes(mode)||!view)return;
 $('graph').querySelector('.map-proof')?.remove();
 if(isDocumentMode()&&documents?.ready){
  FishMemoryMap.render($('graph'),documents,{select:id=>{
   if(planSelection(id))return;
   const item=documents.items.find(row=>row.path===id);
   if(item?.volumeEvidence)showDetail(item.volumeEvidence);
   else if(item?.noteId)showNoteSelection({id:item.noteId});
   else if(item?.firstSource?.id)showEventSource(item);
   else showArchiveFile(id);
  },selectEdge:edge=>edge.plan?showPlan(edge):edge.noteLink?showNoteSelection(edge):showArchiveProof(edge),leaveDetail:closeGraphDetail,
   selected,collapsed,shape:'radial',motion:motionEnabled});
  return;
 }
 FishMemoryMap.render($('graph'),mode==='radial'?withPlans(view):view,{select:id=>planSelection(id)||showDetail(id),selectEdge:edge=>edge.plan?showPlan(edge):showEdge(edge,$('graph').querySelector('.cluster-frame')),leaveDetail:closeGraphDetail,selectTopic:path=>{browseGroup='';topic=path;offset=0;load();},selected,collapsed,shape:mode==='radial'?'radial':'tree',motion:motionEnabled});
}
async function scopedRequest(path,body={}){
 const response=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace})});
 const result=await response.json();if(!response.ok)throw Error(result.error);return result;
}
function readConversation(sessionId){
 return scopedRequest('manage/companion-note-map',sessionId?{sessionId}:{});
}
async function readArchive(){
 const options=documentOptions();
 if(mode==='archiveFiles')return api('document-graph',options);
 const select=$('archiveChat'),sessionId=select.value;
 const includeChat=['all','owner'].includes(options.archiveScope);
 const [graph,scope,map]=await Promise.all([api('document-graph',options),
  includeChat?scopedRequest('ordinary/state').catch(()=>null):null,
  includeChat?readConversation(sessionId).catch(()=>null):null]);
 const warnings=[];
 if(scope){
  const choices=FishWorkspace.chatOptions(scope);
  if(sessionId&&!choices.some(c=>c.value===sessionId))choices.push(new Option('原先选择的聊天暂不可用',sessionId));
  select.replaceChildren(...choices);select.value=sessionId;
 }else if(includeChat)warnings.push('聊天列表暂时读不到。');
 select.hidden=!includeChat;select.labels[0].hidden=!includeChat;
 if(includeChat&&!map)warnings.push('随手记读取失败，请刷新重试。');
 $('archiveNoteStatus').textContent=warnings.join(' ');
 $('archiveReceipt').textContent=map?.lastRun?'最近一次 · '+FishWorkspace.runDescription(map.lastRun):'';
 const byId=new Map((map?.items??[]).map(item=>[item.id,item]));
 const groups=new Map(),related=[],lines=[];
 const notePath=id=>'conversation/'+id;
 for(const item of byId.values()){
  const name=item.group||'近期对话',key='conversation:'+name;
  const group=groups.get(key)??{key,family:'对话记忆',name,count:0};group.count++;groups.set(key,group);
  graph.items.push({path:notePath(item.id),noteId:item.id,title:item.title||item.text,kind:'memory',browseGroupKey:key,
   at:item.evidence?.find(e=>e.at!=null&&e.timeKind!=='note-saved')?.at,topic:name});
 }
 for(const edge of graph.links){
  if(edge.kind==='preview_topic')related.push(edge);
  else if(edge.suggestions){
   if(edge.suggestions.some(e=>e.kind==='same_topic'))related.push({...edge,proof:{...edge.proof,onlySimilar:true}});
   if(edge.suggestions.some(e=>e.kind!=='same_topic'))lines.push({...edge,proof:{...edge.proof,onlySimilar:false}});
  }else lines.push(edge);
 }
 for(const [entries,isRelated] of [[map?.links??[],false],[map?.related??[],true]]){
  for(const edge of entries){
   if(!byId.has(edge.from)||!byId.has(edge.to)||edge.from===edge.to||!edge.reason)continue;
   if(!isRelated&&!['companion','progress','follow-up'].includes(edge.kind))continue;
   const proof={noteLink:true,from:edge.from,to:edge.to,kind:edge.kind,related:isRelated};
   const row={kind:edge.kind,from:notePath(edge.from),to:notePath(edge.to),reason:edge.reason,proof,count:1};
   (isRelated?related:lines).push(row);
  }
 }
 graph.groups.push(...groups.values());graph.links=lines;graph.noteCount=byId.size;graph.sessionId=sessionId;
 graph.hasChats=select.options.length>1;
 graph.ready=graph.ready||byId.size>0||graph.hasChats;
 const names=new Map(graph.items.map(row=>[row.path,row.graphTitle||row.title]));
 const panel=$('archiveRelated'),list=panel.querySelector('div');panel.hidden=!related.length;
 panel.querySelector('summary').textContent='相关 · '+related.length;list.replaceChildren();
 function addRelated(offset){
  for(const row of related.slice(offset,offset+24)){
   const b=el('button',names.get(row.from)+' ／ '+names.get(row.to));
   b.onclick=()=>row.proof?.noteLink?showNoteSelection(row.proof):showArchiveProof(row.proof??row);list.append(b);
  }
  if(offset+24<related.length){
   const more=el('button','更多相关记忆');more.onclick=()=>{more.remove();addRelated(offset+24);};list.append(more);
  }
 }
 addRelated(0);
 const timeRange=(label,times)=>{
  const dated=times.filter(t=>t!=null).map(t=>typeof t==='number'&&t>=1e9&&t<1e11?t*1000:t)
   .filter(t=>Number.isFinite(+new Date(t))).sort((a,b)=>new Date(a)-new Date(b));
  if(!dated.length)return '';
  const first=archiveTime(dated[0]),last=archiveTime(dated.at(-1));
  return label+' · '+first+(first===last?'':' 至 '+last);
 };
 const evidence=[...byId.values()].flatMap(item=>item.evidence??[]);
 const events=timeRange('原话日期',[...graph.items.filter(row=>!row.noteId).map(row=>row.at),...evidence.filter(e=>e.timeKind!=='note-saved').map(e=>e.at)]);
 const notes=timeRange('随手记写于',evidence.filter(e=>e.timeKind==='note-saved').map(e=>e.at));
 $('archivePeriod').textContent=[events,notes].filter(Boolean).join(' ／ ')||'原话日期尚未记录';
 $('archivePeriod').title='按本机时区显示 · '+Intl.DateTimeFormat().resolvedOptions().timeZone;
 return graph;
}
async function showEventSource(item){
 if(!leaveArchive())return;
 archiveDirty=false;const ticket=++detailTicket,doc=documents,p=$('detail');selected=item.path;
 reader('detail');p.replaceChildren(el('p','正在读取原话…'));renderGraph();
 try{
  const {quote,...ref}=item.firstSource;
  const raw=await library('document-workspace-original',{bundleId:doc.bundleId,...ref});
  if(ticket!==detailTicket||documents!==doc)return;
  if(quote&&!originalContains(raw.text,quote))throw Error('source_unavailable');
  const open=el('button','打开所属档案');open.onclick=()=>showArchiveFile(ref.id);
  p.replaceChildren(el('h2',item.graphTitle),showArchiveOriginal(raw),open);
 }catch(e){if(ticket===detailTicket)p.textContent=FishWorkspace.errorMessage(e.message);}
}
async function showNoteSelection(selection){
 if(!leaveArchive())return;
 archiveDirty=false;const ticket=++detailTicket,doc=documents,p=$('detail');
 selected=selection.id?'conversation/'+selection.id:null;
 reader('detail');p.replaceChildren(el('p','正在核对原话…'));if(selection.id)renderGraph();
 try{
  const map=await readConversation(doc.sessionId);
  if(ticket!==detailTicket||doc!==documents)return;
  const byId=new Map(map.items.map(row=>[row.id,row]));
  const ids=selection.id?[selection.id]:[selection.from,selection.to];
  const edge=selection.id?null:(selection.related?map.related:map.links)?.find(row=>row.from===selection.from&&row.to===selection.to&&row.kind===selection.kind);
  if(ids.some(id=>!byId.has(id))||(!selection.id&&!edge))throw Error('source_unavailable');
  p.replaceChildren();
  if(edge){
   p.append(el('h2',selection.related?'相关':FishWorkspace.relationNames[edge.kind]),el('p',edge.reason,'note-map-explanation'));
   for(const ref of edge.evidence??[])if(ref.quote)p.append(FishWorkspace.evidenceBlock(ref));
   if(!selection.related){
    // One stroke can carry both her own explanation and a later checked relationship.
    for(const other of map.links.filter(e=>e.kind!==edge.kind&&ids.includes(e.from)&&ids.includes(e.to)&&e.from!==e.to)){
     p.append(el('h3',FishWorkspace.relationNames[other.kind]||'其他联系'),el('p',other.reason));
     for(const ref of other.evidence??[])if(ref.quote)p.append(FishWorkspace.evidenceBlock(ref));
    }
   }
  }
  for(const id of ids){
   const item=byId.get(id),block=el('section',undefined,'edge-side');
   block.append(el(edge?'h3':'h2',item.title||item.text));
   if(item.title&&item.title!==item.text)block.append(el('p',item.text,'prose'));
   if(item.origin==='companion'){
    block.append(el('small',item.joined?'已加入记忆树':'仅存为随手记','note-map-status'));
    if(item.reason)block.append(el('p','她选这条的理由：'+item.reason));
   }
   const evidence=item.evidence?.filter(ref=>ref.quote)??[];
   for(const ref of evidence)block.append(FishWorkspace.evidenceBlock(ref));
   if(!evidence.length)block.append(el('p','这条记忆暂时没有可核对的原话。','muted'));
   p.append(block);
  }
  if(innerWidth<=900)p.scrollIntoView({block:'nearest'});
 }catch(e){if(ticket===detailTicket)p.textContent=FishWorkspace.errorMessage(e.message);}
}
function renderArchiveFiles(){
 const cards=$('cards');cards.replaceChildren();
 for(const g of documents?.groups??[]){
  if(volumeMode()&&!documents.items.some(d=>d.volume&&d.browseGroupKey===g.key))continue;
  const group=el('section',undefined,'archive-file-group');
  group.append(el('h3',g.family===g.name?g.name:g.family+' · '+g.name));
  for(const file of documents.items.filter(d=>d.browseGroupKey===g.key&&(!volumeMode()||d.volume))){
   const button=el('button',file.title+' · '+file.count+' 条出处','archive-file-row');
   button.onclick=()=>showArchiveFile(file.path);group.append(button);
  }
  cards.append(group);
 }
}
const archiveClock=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function archiveTime(at){
 if(typeof at==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(at))return at;
 if(typeof at==='number'&&Math.abs(at)>=1e9&&Math.abs(at)<1e11)at*=1000;
 if(!at)return '时间未记录';
 const date=new Date(at);
 return Number.isNaN(+date)?'时间未记录':archiveClock.format(date);
}
function showArchiveOriginal(raw){
 const row=el('section',undefined,'archive-original');
 row.append(el('p',(raw.speaker||'说话人未记录')+' · '+archiveTime(raw.at),'archive-time'),el('pre',originalText(raw)));
 return row;
}
const archiveLink=/\[(?<label>[^\]\n]+)\]\((?<path>\.\.\/\.\.\/[^()\s]+\.txt)\)/gu;
function archiveText(text){
 return text.replace(archiveLink,'$<label>').replace(/\*\*([^*]+)\*\*/gu,'$1').replace(/\\([\\\[\]*_~<>])/gu,'$1');
}
function renderArchiveReading(container,text,sources,openSource){
 const paths=new Map(sources.map(source=>[source.offlinePath,source]));
 const lines=text.split(/\r?\n/u),fragment=document.createDocumentFragment();
 let index=false;
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(/^## 原话分类索引\s*$/u.test(line)){index=true;continue;}
  if(/^## (?!原话分类索引)/u.test(line))index=false;
  if(index||!line.trim()||line.startsWith('<!-- fish-rings-event:')||/^# /u.test(line))continue;
  const heading=/^(#{2,6}) (.+)$/u.exec(line);
  if(heading){
   fragment.append(el(heading[1].length===2?'h3':'h4',archiveText(heading[2])));
   continue;
  }
  if(line.startsWith('> ')){
   const card=el('div',undefined,'archive-reading-quote');
   let next=i+1;
   while(next<lines.length&&!lines[next].trim())next++;
   const link=[...(lines[next]??'').matchAll(archiveLink)];
   if(link.length===1&&/^\s*-\s+\[(?:原话|打开原文)\]/u.test(lines[next])){
    let path;
    try{path=decodeURIComponent(link[0].groups.path.slice(6));}catch{/* The original index is still available. */}
    const source=paths.get(path);
    if(source){
     const detail=el('details');
     const toggle=el('summary',archiveTime(source.at),'archive-time');
     toggle.setAttribute('aria-label',archiveTime(source.at)+' · 展开完整原话');
     detail.append(toggle);
     detail.ontoggle=async()=>{
      if(!detail.open||detail.childElementCount>1)return;
      const result=el('div','正在读取原话…','muted');detail.append(result);
      try{const original=await openSource(source);result.replaceWith(showArchiveOriginal(original));}
      catch{result.remove();detail.open=false;container.dispatchEvent(new Event('archive-source-error'));}
     };
     card.append(detail);i=next;
    }
   }
   // Keep the original excerpt visible while the timestamp opens the full source.
   const quote=el('blockquote',archiveText(line.slice(2)));
   if(card.firstChild)card.firstChild.after(quote);else card.append(quote);
   fragment.append(card);
   continue;
  }
  if(/^\s*-\s+\[(?:原话|打开原文)\]/u.test(line)&&[...line.matchAll(archiveLink)].length)continue;
  fragment.append(el('p',archiveText(line)));
 }
 container.replaceChildren(fragment);
}
async function openVolume(target){
 if(busy||!documents?.volume||!leaveArchive())return;
 const doc=documents,ticket=++detailTicket,p=$('detail');
 if(target.path){selected=target.path;renderGraph();}
 document.body.classList.remove('map-focus');
 $('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';
 reader('detail');p.replaceChildren(el('p','正在核对当前可读内容…','muted'));
 try{
  const result=await api('volume-read',{...target,bundleId:doc.bundleId,archiveScope:$('documentScope').value,
   showStrong:$('contentLinks').checked,showTopics:$('previewLinks').checked});
  if(ticket!==detailTicket||doc!==documents)return;
  const article=!!target.path;
  const suggested=result.kind==='archive_suggestion';
  p.replaceChildren(el('h2',article?result.title:suggested?'模型线索 · 待核对':result.kind==='reviewed_relation'?'关联依据':result.kind==='preview_topic'?'共同话题':'档案归属'));
  if(article){
   p.append(el('p',result.family+' · '+result.rows.length+' 条 · 按当前可读原话整理','muted'));
   const download=el('button','保存 Markdown');
   download.onclick=async()=>{
    const data=await api('volume-read',{path:target.path,bundleId:doc.bundleId,archiveScope:$('documentScope').value}).catch(()=>null);
    if(ticket!==detailTicket||doc!==documents)return;
    if(!data){download.textContent='资料有变化，请刷新';return;}
    const a=el('a');a.download=data.family+'-'+data.title.replace(/[\\/:*?"<>|]/gu,'_')+'.md';
    a.href=URL.createObjectURL(new Blob([data.text],{type:'text/markdown;charset=utf-8'}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),15000);
   };
   p.append(download);
   if(result.links.length){
    const list=el('details');list.append(el('summary','这份档案的连线 · '+result.links.length));
    for(const l of result.links){const b=el('button',l.reason,'archive-file-row');b.onclick=()=>showArchiveProof(l);list.append(b);}
    p.append(list);
   }
  }else{
   p.append(el('p',result.reason,'prose'));
   if(suggested)p.append(el('p','模型两次判断一致，仍可能是两件事。未写入正式记忆，可分别打开原话。','muted'));
   if(result.kind==='reviewed_relation')p.append(el('p','依据共 '+result.sides.length+' 段 · 点击下方按钮核对出处','muted'));
  }
  let last;
  for(const row of result.rows??result.sides){
   const mark=suggested||result.kind==='reviewed_relation'?(row===result.sides[0]?'A · ':row===result.sides.at(-1)?'B · ':'补充 · '):'';
   if(row.title!==last||!article){last=row.title;p.append(el('h3',mark+row.title));}
   const section=el('section',undefined,'edge-side volume-row');
   const open=el('button',row.label==='导入摘录'?'核对导入摘录':'核对来源','file-history-button');
   open.onclick=()=>showDetail(row.path);
   section.append(el('blockquote',row.quote),open);
   if(row.hasContext){
    const nearby=el('button','看前后文'),box=el('div');
    nearby.title='只读当前可见的主人原话，不调用模型';
    nearby.onclick=async()=>{
     if(box.childElementCount){box.replaceChildren();nearby.textContent='看前后文';return;}
     nearby.disabled=true;
     try{
      const group=await api('volume-read',{contextPath:row.path,bundleId:doc.bundleId,archiveScope:$('documentScope').value});
      if(ticket!==detailTicket||doc!==documents)return;
      box.append(el('p',group.imported?'同批导入的主人摘录，按时间排列。原会话未核实，不代表同一件事。':'同一私聊中连续的主人原话。只展示可核对的片段。','muted'));
      for(const part of group.rows){
       const at=new Date(part.at).toLocaleString('zh-CN',{hour12:false});
       const source=el('button',(part.path===row.path?'当前 · ':'')+at+' · 查看原件');
       source.onclick=()=>showDetail(part.path);
       box.append(source,el('blockquote',part.quote));
      }
     }catch{box.replaceChildren(el('p','来源已变化，请刷新后重试。'));}
     finally{nearby.disabled=false;nearby.textContent='收起前后文';}
    };
    section.append(nearby,box);
   }
   p.append(section);
  }
  if(!article)for(const id of [target.from,target.to]){
   const file=doc.items.find(n=>n.path===id&&n.volume);
   if(file){const b=el('button','打开'+file.title);b.onclick=()=>showArchiveFile(id);p.append(b);}
  }
  p.scrollTop=0;
 }catch{if(ticket===detailTicket)p.replaceChildren(el('p','档案内容已经变化或来源不可用，请刷新。'));}
}
async function showArchiveFile(id){
 if(volumeMode())return openVolume({path:id});
 if(!documents?.ready||busy||!leaveArchive())return;
 archiveDirty=false;
 selected=id;const ticket=++detailTicket,doc=documents,p=$('detail'),ref={bundleId:documents.bundleId,id};
 reader('detail');p.replaceChildren(el('p','正在打开 Markdown…'));renderGraph();
 try{
  const r=await library('document-workspace-read',ref);
  if(ticket!==detailTicket||documents!==doc)return;
  let revision=r.revision,savedText=r.text,saving=false;
  const reading=el('article',undefined,'archive-reading'),editor=el('section'),changes=el('section'),tabs=el('div',undefined,'archive-editor-tabs');
  const openSource=source=>library('document-workspace-original',{...ref,path:source.path,sourceId:source.sourceId});
  renderArchiveReading(reading,savedText,r.sources,openSource);
  const textarea=el('textarea'),save=el('button','保存草稿'),note=el('p','已保存','muted');
  textarea.value=r.text;textarea.rows=16;textarea.maxLength=180000;textarea.className='archive-editor';
  textarea.setAttribute('aria-label','Markdown 草稿');
  note.setAttribute('role','status');save.disabled=true;
  textarea.oninput=()=>{
   archiveDirty=textarea.value!==savedText;save.disabled=!archiveDirty||saving;
   note.textContent=archiveDirty?'有未保存的改动':'已保存';
  };
  save.onclick=async()=>{
   if(saving||!archiveDirty)return;
   const text=textarea.value;saving=true;save.disabled=true;note.textContent='正在保存草稿…';
   try{
    const next=await library('document-workspace-save',{...ref,revision,text});
    if(ticket!==detailTicket)return;
    revision=next.revision;savedText=text;archiveDirty=textarea.value!==savedText;
    renderArchiveReading(reading,savedText,r.sources,openSource);
    note.textContent=archiveDirty?'草稿已保存，仍有未保存的编辑':'草稿已保存，尚未发布';
   }catch(e){if(ticket===detailTicket)note.textContent=window.FishWorkspace.errorMessage(e.message);}
   finally{saving=false;if(ticket===detailTicket)save.disabled=!archiveDirty;}
  };
  const sources=el('details'),output=el('section');
  sources.append(el('summary','出处 · '+r.sources.length+' 条原话'));
  const sourceNotice=el('p','','muted');sourceNotice.setAttribute('role','status');
  reading.addEventListener('archive-source-error',()=>{sourceNotice.textContent='暂时无法打开原话，请重试。';});
  for(const source of r.sources){
   const button=el('button',archiveTime(source.at)+' · '+shortTitle(source.title));
   button.onclick=async()=>{
    try{
     const raw=await openSource(source);
     if(ticket===detailTicket)output.replaceChildren(showArchiveOriginal(raw));
    }catch(e){if(ticket===detailTicket)output.textContent=window.FishWorkspace.errorMessage(e.message);}
   };
   sources.append(button);
  }
  const time=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const log=el('div',undefined,'archive-file-history'),diff=el('div',undefined,'archive-file-diff');
  changes.append(log,diff);changes.hidden=true;
  async function addHistory(offset=0){
   const page=await library('document-workspace-history',{...ref,offset});
   if(ticket!==detailTicket)return;
   if(!offset){log.replaceChildren();diff.replaceChildren();}
   for(const item of page.items){
    const entry=el('button',item.kind+' · '+time.format(new Date(item.at)),'archive-history-row');
    entry.append(el('small',item.revision.slice(0,10)));
    entry.onclick=async()=>{
     try{
      const change=await library('document-workspace-change',{...ref,revision:item.revision});
      if(ticket!==detailTicket)return;
      for(const row of log.querySelectorAll('.archive-history-row'))row.setAttribute('aria-pressed',String(row===entry));
      FishMemoryDiff.render(diff,change.before,change.after);
     }catch(e){if(ticket===detailTicket)diff.textContent=window.FishWorkspace.errorMessage(e.message);}
    };
    log.append(entry);
   }
   if(page.next!==null){
    const more=el('button','更早的改动');
    more.onclick=async()=>{try{await addHistory(page.next);more.remove();}catch(e){diff.textContent=window.FishWorkspace.errorMessage(e.message);}};
    log.append(more);
   }
   if(!offset)log.querySelector('.archive-history-row')?.click();
  }
  const readTab=el('button','阅读'),editTab=el('button','编辑 Markdown'),historyTab=el('button','文件改动记录');
  const panels=[[readTab,reading],[editTab,editor],[historyTab,changes]];
  const show=active=>{for(const [tab,panel] of panels){panel.hidden=tab!==active;tab.setAttribute('aria-pressed',String(tab===active));}};
  readTab.onclick=()=>show(readTab);
  editTab.onclick=()=>show(editTab);
  historyTab.onclick=async()=>{
   show(historyTab);
   try{await addHistory();}catch(e){if(ticket===detailTicket)diff.textContent=window.FishWorkspace.errorMessage(e.message);}
  };
  show(readTab);tabs.append(readTab,editTab,historyTab);editor.append(textarea,save,note);
  p.replaceChildren(el('h2',r.card.label),el('small','草稿更新 · '+archiveTime(r.at)),tabs,reading,editor,changes,sources,sourceNotice,output);
  const first=doc.items.find(item=>item.path===id)?.firstSource;
  if(first){
   try{const raw=await openSource(first);if(ticket===detailTicket&&doc===documents)reading.prepend(showArchiveOriginal(raw));}
   catch{if(ticket===detailTicket)sourceNotice.textContent='首条出处暂时无法打开。';}
  }
  if(innerWidth<=900)p.scrollIntoView({block:'nearest'});
 }catch(e){if(ticket===detailTicket)p.textContent=window.FishWorkspace.errorMessage(e.message);}
}
async function library(path,body){
 const response=await fetch('/api/library/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify(body)});
 const result=await response.json();if(!response.ok)throw Error(result.error);return result;
}
async function showArchiveProof(edge){
 if(edge.volume)return openVolume({from:edge.from,to:edge.to});
 if(!leaveArchive())return;
 archiveDirty=false;
 const p=$('detail'),ticket=++detailTicket;
 reader('detail');p.replaceChildren(el('p','正在核对两端出处…'));
 try{
  const proof=await api('document-graph-proof',{from:edge.from,to:edge.to,previewHash:edge.previewHash,...documentOptions()});
  if(ticket!==detailTicket)return;
  p.replaceChildren(el('h2',proof.title??'主题参考'));
  if(proof.reason)p.append(el('p',proof.reason));
  if(proof.scopedLabel)p.prepend(el('span',proof.scopedLabel+(proof.drafted?' · 已写入草稿 · 未发布':' · 待确认'),'chip'));
  const list=el('div',undefined,'event-proof-sources');
  for(const group of proof.suggestions??[proof]){
   if(proof.suggestions&&edge.onlySimilar!==undefined&&((group.kind==='same_topic')!==edge.onlySimilar))continue;
   if(proof.suggestions){
    const names={same_topic:'同一话题',continues:'可能的后续',rescheduled:'可能的改期',contradicts:'说法待核对'};
    list.append(el('h3',names[group.kind]??'整理建议'),el('p',group.reason));
   }
   for(const [i,side] of group.sides.entries()){
   const card=el('section',undefined,'edge-side');
   if(!side.quote){card.append(el('h3',side.title),showArchiveOriginal(side));list.append(card);continue;}
   const label=side.title||'第 '+(i+1)+' 段原话';
   const source=el('details');
   source.append(el('summary','查看完整原话'),showArchiveOriginal(side));
   card.append(el('h3',label),el('p',(side.speaker||'说话人未记录')+' · '+archiveTime(side.at),'archive-time'),el('blockquote',side.quote),source);
   const doc=documents.items.find(item=>item.path===side.documentId);
   if(doc){const open=el('button','打开档案 · '+doc.title);open.onclick=()=>showArchiveFile(doc.path);card.append(open);}
   list.append(card);
   }
  }
  p.append(list);
  if(innerWidth<=900)p.scrollIntoView({block:'nearest'});
 }catch(e){if(ticket===detailTicket)p.textContent=window.FishWorkspace.errorMessage(e.message);}
}
function closeGraphDetail(){
 if(!leaveArchive())return;
 archiveDirty=false;
 detailTicket++;selected=null;historyPath=null;
 for(const card of $('cards').children)card.removeAttribute('aria-current');
 renderGraph();resetDetail();reader('detail');
}
async function showDetail(path){if(busy)return;document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';const key=view.viewId,selectedWorkspace=workspace,ticket=++detailTicket;selected=path;historyPath=path;for(const c of $('cards').children)c.setAttribute('aria-current',String(c.dataset.memoryPath===path));renderGraph();reader('detail');$('detail').replaceChildren(el('p','正在读取这条记忆…','muted'));try{const r=await api('detail',{viewId:key,path});if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;reader('detail');const p=$('detail');p.replaceChildren();p.classList.remove('detail-reveal');void p.offsetWidth;p.classList.add('detail-reveal');if(r.status!=='ready'){p.append(el('h2',r.status==='needs_revision'?'原话有更正':'这条记忆暂不可用'),el('p',r.message??'请刷新列表，查看当前可用内容。'));return;}const historyButton=el('button','后来改了什么','file-history-button');historyButton.onclick=()=>{historyPath=path;historyDate=null;reader('history');renderHistory();showFirstMatchingChange();showHistory();};p.append(historyButton);if(workspace==='own'&&!r.identityProfile&&r.provenance?.kind!=='role_card'){const a=el('a','查看经历沿革','file-history-button');a.href='/library#experience/'+view.snapshotId+'/'+path;p.append(a);}
if(r.provenance?.sourceKind==='external-exported-memory-not-original-chat')p.append(el('p','导入的是旧记忆副本，下方保存的是导出文字，并非原始聊天逐字记录。','notice'));
if(r.provenance?.kind==='portable_import')p.append(el('p','这条记忆从交换文件导入。下方是文件保留的依据；说话人和聊天现场尚未核实。','notice'));
const review=r.provenance?.semanticReview;
if(review?.categoryEvidence?.length){const sources=new Map(r.originals.map(o=>[o.eventId,o.text]));const quotes=review.categoryEvidence.filter(q=>originalContains(sources.get(q.sourceId),q.quote));if(quotes.length){const why=el('details');why.className='category-evidence';why.append(el('summary','为什么归入「'+r.topic+'」'));for(const q of quotes){const who={export_head:'摘录前一句',export_reply:'摘录中的回话',user:'用户原话',assistant:'伙伴回话'}[q.speaker];if(who)why.append(el('strong',who));why.append(el('blockquote',q.quote));}p.append(why);}}
const relations=(view.links??[]).filter(e=>e.from===path||e.to===path);if(relations.length){const group=el('details',undefined,'related-memories');group.append(el('summary','相关记忆 · '+relations.length+' 条线索'));for(const edge of relations){const title=edge.from===path?edge.toTitle:edge.fromTitle;const b=el('button','核对依据 · '+shortTitle(title));b.onclick=()=>showEdge(edge);group.append(b,el('small',FishMemoryMap.relationDescription(edge)));}p.append(group);}p.append(el('span',r.identityProfile?'伙伴身份':r.topic,'chip'),el('h2',r.title),el('div',r.body,'prose'),el('hr',undefined,'divider'),el('h3',`当时的原话 · ${r.originals.length} 份`));for(const o of r.originals){const block=el('div',undefined,'source');block.append(el('small','保存的原话'),el('p',originalText(o),'prose'));if(o.eventId){const info=el('details',undefined,'source-reference');info.append(el('summary','查看来源编号'),el('p',o.eventId));block.append(info);}if(workspace==='own'&&o.mediaCount){const a=el('a','查看这段原话的附件（'+o.mediaCount+'）');a.href='/library#media/'+encodeURIComponent(o.eventId);block.append(a);}p.append(block);}if(innerWidth<=900){p.focus({preventScroll:true});p.scrollIntoView({behavior:motionEnabled?'smooth':'instant',block:'start'});}}catch(e){if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;$('detail').replaceChildren(el('h2','暂时没能读到这条记忆'),el('p','请重新点选；仍不可用时，清空搜索后再试。','muted'));$('status').textContent=window.FishWorkspace.errorMessage(e.message);}}
function showChange(h,scroll=true){
 reader('history');for(const b of $('history').children)b.setAttribute('aria-current',String(b.dataset.generation===String(h.generation)));
 $('changeTitle').textContent=h.changes.length>1?h.changes[0].title+' 等 '+h.changes.length+' 个文件':h.changes[0]?.title??('第 '+h.generation+' 次发布');$('changeTime').textContent=(h.timeBasis==='publication'?'发布于 ':'旧版本创建于 ')+formatTime(h.publishedAt);$('changeCommit').textContent=h.commit?'Git '+h.commit.slice(0,12):'Git 提交未记录';$('changeCommit').title=h.commit??'';
 const body=$('changeBody');body.replaceChildren();const changes=h.changes.filter(c=>!historyPath||c.path===historyPath);
 const preview=el('article',undefined,'changed-memory');
 function open(c){preview.replaceChildren();const heading=el('h3'),current=el('button',c.title,'open-current-memory');current.setAttribute('aria-label','打开当前记忆与原话：'+c.title);current.onclick=()=>showDetail(c.path);heading.append(current);preview.append(heading);
 const diff=el('div');FishMemoryDiff.render(diff,c.before,c.after);preview.append(diff);
 const compare=el('details',undefined,'historical-content');compare.append(el('summary','预览当时的完整内容'),el('p',c.path,'memory-path'));for(const [title,text]of [['变更前',c.before??'尚未发布'],['这个版本',c.after??'已移出当前记忆']])compare.append(el('h4',title),el('p',text,'prose'));compare.append(el('h4','这个版本所依据的保存文字'));for(const o of c.originals??[])compare.append(el('p',originalText(o),'prose'));preview.append(compare);}
 if(changes.length>1){
  const picker=el('details',undefined,'change-picker'),toggle=el('summary','切换文件 · '+changes.length+' 个');
  const label=el('label','查找本次改动的文件'),query=el('input'),list=el('select'),hint=el('small'),more=el('button','再显示 40 条');
  query.type='search';query.placeholder='输入记忆名';query.setAttribute('aria-label','筛选本次变化');list.setAttribute('aria-label','选择本次变化的记忆');
  let shown=40,found=changes;
  const refresh=()=>{
   const previous=list.value;found=changes.filter(c=>c.title.toLowerCase().includes(query.value.toLowerCase()));
   list.replaceChildren();
   for(const c of found.slice(0,shown)){const option=el('option',c.title);option.value=c.path;list.append(option);}
   hint.textContent='找到 '+found.length+' 条';more.hidden=shown>=found.length;
   const current=found.slice(0,shown).find(c=>c.path===previous)??found[0];
   if(current){list.value=current.path;open(current);}else preview.replaceChildren(el('p','本次变化中没有匹配的标题。'));
  };
  query.oninput=()=>{shown=40;refresh();};more.onclick=()=>{shown+=40;refresh();};
  list.onchange=()=>{const c=found.find(c=>c.path===list.value);if(c)open(c);};
  label.append(query);picker.append(toggle,label,list,hint,more);body.append(picker);refresh();
 }else if(changes[0])open(changes[0]);else preview.append(el('p','这个版本没有当前筛选的可读变化。'));
 body.append(preview);$('changeDialog').classList.remove('hidden');if(scroll&&innerWidth<=900)$('changeDialog').scrollIntoView({block:'nearest'});
 const hit=changes.find(c=>view?.items?.some(item=>item.path===c.path));
 if(hit&&!$('graph').hidden){$('graph').fishCluster?.selection(hit.path);selected=hit.path;}
}

function select(w){if(busy)return;browseGroup='';workspace=w;window.FishWorkspace?.set(w);selected=null;detailTicket++;collapsed.clear();topic='';offset=0;$('search').value='';$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));$('exampleNotice').classList.toggle('hidden',w!=='example');load();}
const scopeRow=el('div',undefined,'history-scope'),scopeLabel=el('strong'),allHistory=el('button','全部记忆的历史');scopeLabel.id='historyScope';allHistory.id='allMemoryHistory';allHistory.className='hidden';allHistory.onclick=()=>{historyPath=null;renderHistory();showFirstMatchingChange();};scopeRow.append(scopeLabel,allHistory);scopeRow.hidden=true;$('historyPanel').prepend(scopeRow);
$('related').onchange=()=>{offset=0;load();};
$('own').onclick=()=>{initialVolumes=true;mode='radial';select('own');};
$('example').onclick=$('emptyExample').onclick=()=>{mode='radial';select('example');};
for(const [id,value] of Object.entries({volumeMode:'volumes',archiveGraphMode:'archiveGraph',archiveFilesMode:'archiveFiles',radialMode:'radial',graphMode:'graph',listMode:'list'})){
 $(id).onclick=()=>{mode=value==='archiveFiles'&&volumeMode()?'volumeFiles':value;browseGroup='';topic='';offset=0;load();};
}
$('archiveChat').onchange=()=>load();
$('documentScope').onchange=()=>load();
$('browseGroup').onchange=()=>{
 if(!browseGroup)overviewOffset=offset;
 browseGroup=$('browseGroup').value;
 offset=browseGroup?0:overviewOffset;
 load();
};
function search(){browseGroup='';offset=0;if($('search').value.trim())mode='list';load();}$('searchForm').onsubmit=e=>{e.preventDefault();search();};$('findMemory').onclick=search;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search();}};$('clear').onclick=()=>{browseGroup='';topic='';offset=0;$('search').value='';load();};$('next').onclick=()=>{offset=view.nextOffset;load();};$('previous').onclick=()=>{offset=Math.max(0,offset-graphLimit);load();};$('closeDialog').onclick=()=>$('changeDialog').classList.add('hidden');
$('graphLimit').onchange=()=>{graphLimit=Number($('graphLimit').value);offset=0;load();};
$('similarLinks').onchange=()=>load();
$('previewLinks').onchange=()=>load();
$('contentLinks').onchange=()=>load();
$('sourceGroups').onchange=()=>{browseGroup='';offset=0;load();};
$('contentFocus').onchange=()=>{browseGroup='';offset=0;if($('contentFocus').checked){$('contentLinks').checked=true;topic='';$('search').value='';mode='radial';}load();};
$('eventReviewStart').onclick=()=>eventReview('-start');
$('eventReviewRetry').onclick=()=>eventReview('-retry');
$('motionToggle').setAttribute('aria-pressed',String(motionEnabled));$('motionToggle').textContent='动态：'+(motionEnabled?'开':'关');
$('motionToggle').onclick=()=>{
 motionEnabled=!motionEnabled;
 document.body.classList.toggle('motion-paused',!motionEnabled);
 $('motionToggle').setAttribute('aria-pressed',String(motionEnabled));
 $('motionToggle').textContent='动态：'+(motionEnabled?'开':'关');
 if(window.fishNavigate)parent.postMessage({type:'fish-rings-motion-save',nonce:token,enabled:motionEnabled},'*');
 else try{localStorage.setItem('fish-motion',motionEnabled?'on':'off');}catch{}
 $('graph').fishCluster?.motion(motionEnabled);
};
$('focusMap').onclick=()=>{const focus=document.body.classList.toggle('map-focus');$('focusMap').setAttribute('aria-pressed',String(focus));$('focusMap').textContent=focus?'收回图谱':'展开图谱';};

$('detailTab').onclick=()=>reader('detail');$('historyTab').onclick=()=>{reader('history');renderHistory();if(!archiveHistory())showFirstMatchingChange();showHistory();showDatedChanges();};$('olderHistory').onclick=()=>{reader('history');showHistory(true);};
if(location.hash==="#map")setMode("graph");

const datedHistory=el('section');
($('history').closest('.change-workspace')??$('history')).before(datedHistory);
const qqHistory=el('section');
datedHistory.after(qqHistory);
const qqActions={correct:'纠正',moment:'共同纪念',question:'未来问题',revisit:'重访作答',tradition:'商量小传统',join:'参加这一次',skip:'跳过这一次',pause:'暂停小传统',resume:'继续小传统'};
function qqSource(line){
 const node=el('details',undefined,'source-reference');
 node.append(el('summary',line.sender+' · '+formatTime(line.at)+' · 查看 QQ 原话'),el('blockquote',line.text,'source'),el('small','QQ 消息 '+line.messageId+' · 发言人 '+line.userId));
 return node;
}
async function showQqHistory(){
 const opened=view,space=workspace,list=el('div');
 qqHistory.replaceChildren();
 if(space!=='own'||historyPath)return;
 qqHistory.append(list);
 const valid=()=>view===opened&&workspace===space&&qqHistory.contains(list);
 async function page(before){
  const batch=await api('qq-keepsakes',{before});
  if(!valid())return;
  if(!before&&batch.items.length)list.append(el('h3','QQ 陪伴记录'));
  for(const item of batch.items){
   const row=el('details',undefined,'changed-memory'),body=el('div');
   const room=item.room.replace('private:','私聊 ').replace('group:','群聊 ');
   row.append(el('summary',qqActions[item.kind]+' · '+item.title+' · '+room),body);
   row.ontoggle=async()=>{
    body.replaceChildren();if(!row.open)return;
    try{
     const result=await api('qq-keepsakes',{id:item.id});
     if(!valid()||!row.open)return;
     const entry=result.items[0];
     if(!entry){body.append(el('p','这条记录的出处暂时无法核对。'));return;}
     for(const event of entry.events){
      body.append(el('h4',formatTime(event.at)+' · '+qqActions[event.action]));
      if(event.prompt)body.append(el('p',event.prompt));
      if(['moment','question','tradition'].includes(event.action))body.append(el('p','主人选中的原话 · '+event.selected.quote));
      if(event.action==='tradition')body.append(el('p',event.reply.willing?'小鲸鱼愿意一起做。':'小鲸鱼婉拒了。'));
      if(event.reply)body.append(el('p',event.reply.quote?'小鲸鱼 · '+event.reply.quote:'小鲸鱼这次留空。'));
      else if(event.replyStatus==='unavailable')body.append(el('p','主人的原话已保存，当时没能取得小鲸鱼的回应。'));
      else if(event.action==='question')body.append(el('p','旧回答已封存，隔日作答后可查看。'));
      for(const source of event.sources)body.append(qqSource(source));
     }
     for(const revision of entry.revisions)body.append(el('h4','主人后来的纠正'),qqSource(revision.original));
    }catch{if(valid()&&row.open)body.replaceChildren(el('p','暂时没能核对，请合上后再打开。'));}
   };
   list.append(row);
  }
  if(batch.next){
   const more=el('button','更早的 QQ 记录');list.append(more);
   more.onclick=async()=>{more.disabled=true;try{await page(batch.next);more.remove();}catch{more.disabled=false;more.textContent='重新载入更早记录';}};
  }
 }
 try{await page();}catch{if(valid())list.textContent='QQ 陪伴记录暂时无法读取。';}
}
async function showDatedChanges(){
 void showQqHistory();
 const opened=view,space=workspace;
 datedHistory.replaceChildren();
 if(space!=='own'||historyPath)return;
 try{
  const {items}=await api('dated-changes',{});
  if(view!==opened||workspace!==space||historyPath)return;
  for(const item of items){
   const entry=el('details',undefined,'changed-memory');
   const body=el('div');
   entry.append(el('summary',formatTime(item.publishedAt)+' · '+item.title),body);
   entry.ontoggle=async()=>{
    body.replaceChildren();
    if(!entry.open)return;
    try{
     const result=await api('dated-changes',{id:item.id});
     if(!entry.open||view!==opened||workspace!==space)return;
     const detail=result.items[0];
     if(!detail){body.append(el('p','这条纠正的依据已不可用。'));return;}
     body.append(el('p',detail.reply));
     for(const source of detail.sources){
      const quote=el('details');
      quote.append(el('summary',source.date?source.date+' · 当时的原话':'主人的纠正原话'),el('blockquote',source.quote,'source'));
      body.append(quote);
     }
    }catch{if(entry.open)body.replaceChildren(el('p','暂时没能核对原话，请合上后再打开。'));}
   };
   datedHistory.append(entry);
  }
  if(items.length&&!$('history').children.length)$('historyStatus').textContent='';
 }catch{if(view===opened&&workspace===space)datedHistory.replaceChildren(el('p','暂时没能载入聊天纠正。'));}
}
async function showHistory(more=false){
 if(busy)return;if(!view?.viewId){$('history').replaceChildren(el('p','发布后，这里会留下可查看的变化。','muted'));return;}
 const key=view.viewId;if(historyBusy===key||historyLoaded&&!more)return;const space=workspace;historyBusy=key;$('olderHistory').disabled=true;$('historyStatus').textContent='正在读取变化记录…';
 try{const result=await api('history',{viewId:key,offset:more?historyNext:0,limit:more?3:6});if(view?.viewId!==key||workspace!==space)return;
  if(!more)historyRows=[];for(const h of result.history)if(!historyRows.some(old=>old.generation===h.generation))historyRows.push(h);historyRows.sort((a,b)=>b.generation-a.generation);historyLoaded=true;historyNext=result.nextOffset;renderHistory();if(!archiveHistory()&&historyRows.length&&$('changeDialog').classList.contains('hidden')&&$('historyTab').getAttribute('aria-pressed')==='true')showFirstMatchingChange();
 }catch(e){if(view?.viewId===key&&workspace===space){$('historyStatus').textContent=window.FishWorkspace.errorMessage(e.message)+' 请重新打开「修改记录」。';historyLoaded=false;}}
 finally{if(historyBusy===key){historyBusy=null;$('olderHistory').disabled=false;}}
}

function showFirstMatchingChange(){
 const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!historyDate||FishHistoryCalendar.key(new Date(h.publishedAt))===historyDate));
 $('changeDialog').classList.add('hidden');if(match)showChange(match,false);
}
function renderCalendar(){
 const rows=activity??historyRows,complete=!!activity||historyNext===null,today=FishHistoryCalendar.key(new Date());
 if(calendarState?.rows===rows&&calendarState.count===rows.length&&calendarState.complete===complete&&
    calendarState.selected===historyDate&&calendarState.today===today)return;
 calendarState={rows,count:rows.length,complete,selected:historyDate,today};
 FishHistoryCalendar.render($('historyCalendar'),rows,{selected:historyDate,complete,onSelect:async date=>{historyDate=date;const current=view;reader('history');const intent=readerRevision;
 if(date&&activity){historyPath=null;try{for(const h of activity.filter(h=>FishHistoryCalendar.key(new Date(h.publishedAt))===date)){if(historyRows.some(row=>row.generation===h.generation))continue;
  const page=await api('history',{viewId:current.viewId,offset:h.offset,limit:1});if(view!==current||historyDate!==date||readerRevision!==intent)return;
  for(const row of page.history)if(!historyRows.some(old=>old.generation===row.generation))historyRows.push(row);
 }historyRows.sort((a,b)=>b.generation-a.generation);}catch{if(view===current)$('historyStatus').textContent='读取这天的变化失败，请再选一次日期。';return;}}
 const focused=document.activeElement;$('changeDialog').classList.add('hidden');renderHistory();if(focused?.matches('.calendar-day,.activity-date')){const target=focused.matches('.activity-date')?$('historyCalendar').querySelector('.activity-date'):[...$('historyCalendar').querySelectorAll('.calendar-day')].find(b=>b.dataset.date===focused.dataset.date);target?.focus({preventScroll:true});}const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!date||FishHistoryCalendar.key(new Date(h.publishedAt))===date));if(match)showChange(match,false);}});
}
async function showArchiveChange(item){
 reader('history');
 for(const b of $('history').children)b.setAttribute('aria-current',String(b.dataset.path===item.path));
 if(!$('graph').hidden)$('graph').fishCluster?.selection(item.path);
 selected=item.path;
 $('changeTitle').textContent=item.graphTitle||item.title;
 $('changeCommit').textContent='';
 const body=$('changeBody');body.replaceChildren();$('changeDialog').classList.remove('hidden');
 if(item.noteId){
  $('changeTime').textContent='对话里的随手记';
  body.append(el('p','这条在图上，不写进已发布记忆的修改记录。'));
  const open=el('button','打开这条对话记忆');open.onclick=()=>showNoteSelection({id:item.noteId});body.append(open);
  return;
 }
 const id=item.kind==='event_evidence'?item.firstSource?.id:item.path;
 if(!documents?.bundleId||!id){$('changeTime').textContent='';body.append(el('p','这条还没有单独的档案改动。'));return;}
 $('changeTime').textContent='这份档案自己的改动';
 body.append(el('p','正在读取这份档案的改动…','muted'));
 try{
  const page=await library('document-workspace-history',{bundleId:documents.bundleId,id,offset:0});
  if(selected!==item.path)return;
  body.replaceChildren();
  if(!page.items?.length){body.append(el('p','这份档案还没有可查看的改动。'));return;}
  const diff=el('div');
  for(const entry of page.items){
   const button=el('button',entry.kind+' · '+formatTime(entry.at),'history-item');
   button.onclick=async()=>{
    try{const change=await library('document-workspace-change',{bundleId:documents.bundleId,id,revision:entry.revision});if(selected===item.path)FishMemoryDiff.render(diff,change.before,change.after);}
    catch(e){if(selected===item.path)diff.textContent=window.FishWorkspace.errorMessage(e.message);}
   };
   body.append(button);
  }
  body.append(diff);
  const change=await library('document-workspace-change',{bundleId:documents.bundleId,id,revision:page.items[0].revision});
  if(selected===item.path)FishMemoryDiff.render(diff,change.before,change.after);
 }catch(e){if(selected===item.path)body.replaceChildren(el('p',window.FishWorkspace.errorMessage(e.message)));}
}
function renderArchiveHistory(){
 calendarState=null;
 $('historyCalendar').replaceChildren(el('p','这里跟着左边的档案图，不列出已发布记忆的活动日历。','muted'));
 datedHistory.hidden=true;qqHistory.hidden=true;$('olderHistory').classList.add('hidden');scopeRow.hidden=true;
 const items=documents.items??[];
 $('history').replaceChildren();
 $('historyStatus').textContent=items.length?`图上 ${items.length} 条，和左边是同一批。`:'图上还没有档案。';
 for(const item of items){
  const b=el('button',undefined,'history-item');b.disabled=false;b.dataset.path=item.path;
  b.setAttribute('aria-current',String(item.path===selected));
  b.append(el('span',item.graphTitle||item.title),el('small',item.planRole||(item.noteId?'对话记忆':item.kind==='event_evidence'?'串联预览':'档案')));
  b.onclick=()=>planSelection(item.path)||showArchiveChange(item);$('history').append(b);
 }
}
function renderHistory(){
 if(archiveHistory()){
  if(!$('historyPanel').classList.contains('hidden'))renderArchiveHistory();
  return;
 }
 renderCalendar();
 if($('historyPanel').classList.contains('hidden'))return;
 const scopeTitle=historyPath?(view?.items.find(i=>i.path===historyPath)?.title??'这条记忆'):'全部记忆';
 $('historyScope').textContent=scopeTitle;scopeRow.hidden=!historyPath;$('allMemoryHistory').classList.toggle('hidden',!historyPath);
 $('historyDateLabel').textContent=historyDate??'';$('historyDateLabel').parentElement.hidden=!historyDate;
 const current=$('history').querySelector('[aria-current=true]')?.dataset.generation;
 $('clearHistoryDate').classList.toggle('hidden',!historyDate);$('history').replaceChildren();
 for(const h of historyRows){if(historyPath&&!h.changes.some(c=>c.path===historyPath))continue;if(historyDate&&FishHistoryCalendar.key(new Date(h.publishedAt))!==historyDate)continue;const b=el('button',undefined,'history-item');b.disabled=false;b.dataset.generation=h.generation;b.setAttribute('aria-current',String(b.dataset.generation===current));b.append(el('span',h.changes.map(c=>c.title).slice(0,2).join('、')+(h.changes.length>2?' 等':'')),el('small',formatTime(h.publishedAt)),el('small',(h.commit?h.commit.slice(0,8)+' · ':'')+h.changes.length+' 个文件'));b.onclick=()=>showChange(h);$('history').append(b);}
 datedHistory.hidden=!!historyPath;
 qqHistory.hidden=!!historyPath;
 $('olderHistory').classList.toggle('hidden',historyNext===null);$('historyStatus').textContent=($('history').children.length || (!datedHistory.hidden && datedHistory.children.length))?'':historyDate?'这一天尚无符合筛选的可读变化。':'这一批没有符合筛选的可读变化，可继续载入更早记录。';
}
$('clearHistoryDate').onclick=()=>{historyDate=null;renderHistory();showFirstMatchingChange();};

$('completeActivity').onclick=async()=>{if(archiveHistory()){$('historyStatus').textContent='档案图的改动在每条档案自己的记录里。';return;}if(historyBusy||busy)return;reader('history');renderHistory();const key=view?.viewId;if(!key)return;$('completeActivity').disabled=true;try{if(!historyLoaded)await showHistory();for(let i=0;i<20&&historyNext!==null&&view?.viewId===key;i++){const before=historyNext;await showHistory(true);if(historyNext===before)break;}}finally{$('completeActivity').disabled=false;}if(view?.viewId===key)$('historyStatus').textContent=historyNext===null?'已载入这个浏览版本的全部可读变化。':'本次最多补入 60 个版本；可以继续补全，已读部分保留。';};
load();
