let activity=null,historyPath=null;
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
const $=id=>document.getElementById(id);let workspace=window.FishWorkspace?.initial??'own',view=null,topic='',mode='radial',offset=0,busy=false,selected=null,detailTicket=0;const collapsed=new Set();
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;if(tag==='button')e.disabled=busy;return e;}
async function api(route,body){const r=await fetch('/api/visual/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace})});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
function resetDetail(){$('detail').replaceChildren(el('span','原话可核对','chip'),el('h2','点一条记忆，查看原话'),el('p','点图里的记忆名字，就能核对当时怎么说。','muted'));}
async function load(){
 if(busy)return;busy=true;datedHistory.replaceChildren();const releaseViewId=view?.viewId;view=null;selected=null;detailTicket++;
 for(const e of document.querySelectorAll('button,input,select'))e.disabled=true;
 const graph=$('graph');
 graph.fishCluster?.stop();graph.fishCluster=null;
 graph.inert=true;graph.setAttribute('aria-busy','true');
 graph.replaceChildren();
 for(const id of ['cards','topics','history','historyCalendar','changeBody'])$(id).replaceChildren();
 calendarState=null;
 for(const id of ['previous','next','changeDialog','empty'])$(id).classList.add('hidden');
 activity=null;historyRows=[];historyDate=null;historyPath=null;$('historyDateLabel').textContent='全部已载入变化';$('clearHistoryDate').classList.add('hidden');$('historyStatus').textContent='';$('olderHistory').classList.add('hidden');$('count').textContent='—';$('version').textContent='—';$('topicCount').textContent='—';$('results').textContent='正在读取…';resetDetail();reader('history');$('status').textContent='正在读取记忆…';
 try{view=await api('state',{query:$('search').value,related:$('related').checked,topic,offset,releaseViewId,includeHistory:false,graphLimit,similarLinks:$('similarLinks').checked});render();$('status').textContent='';}
 catch(e){graph.replaceChildren();$('status').textContent=e.message;$('results').textContent='本次没有读到结果，请清空后重新读取。';}
 finally{busy=false;graph.inert=false;graph.removeAttribute('aria-busy');for(const e of document.querySelectorAll('button,input,select'))e.disabled=false;}if(view?.viewId){const key=view.viewId;void showHistory().then(async()=>{if(view?.viewId!==key||historyNext===null)return;try{const rows=await api('activity',{viewId:key});if(view?.viewId===key){activity=rows;renderHistory();}}catch{/* The loaded history and explicit retry remain available. */}});}
}
function reader(which){readerRevision++;$('detailTab').setAttribute('aria-pressed',String(which==='detail'));$('historyTab').setAttribute('aria-pressed',String(which==='history'));$('detail').classList.toggle('hidden',which!=='detail');$('historyPanel').classList.toggle('hidden',which!=='history');}
function originalText(o){try{const v=JSON.parse(o.text);if(v.format==='dsh-observed-turn-v1'&&Array.isArray(v.dialogue)&&v.dialogue.every(m=>['user','assistant'].includes(m.role)&&typeof m.text==='string'))return v.dialogue.map(m=>(m.role==='user'?'你：':v.assistantKind==='recorder_ack'?'记录器回执：':'伙伴当时的回应：')+m.text).join('\n');}catch{}return o.text;}
function render(){const items=view.items;$('linkSummary').textContent=`${view.links.filter(e=>e.kind!=='similar_words').length} 条来源或关联 · ${view.links.filter(e=>e.kind==='similar_words').length} 条词语线索`;if(view.total>items.length)$('linkSummary').textContent+=' · 当前范围内';$('count').textContent=view.visibleTotal??0;$('topicCount').textContent=view.topics.filter(t=>t.depth===1).length;$('version').textContent=view.generation??'—';$('results').textContent=view.total?`找到 ${view.total} 条 · 当前 ${offset+1}–${offset+items.length} 条`:'还没有符合条件的记忆';
 const topics=$('topics');topics.replaceChildren();for(const t of [{path:'',label:'全部',count:view.visibleTotal??0},...view.topics]){const b=el('button');b.append(el('span',t.label),el('span',String(t.count),'topic-count'));b.className='depth-'+(t.depth??0);b.setAttribute('aria-pressed',String(topic===t.path));b.onclick=()=>{topic=t.path;offset=0;load();};topics.append(b);}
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
  p.replaceChildren(el('h2',proof.kind==='similar_words'?'为什么用词相近':'这两条为什么有关'),el('p',proof.reason));
  if(!proof.verified)p.append(el('p','尚无定论 · 请对照两端原话。','notice'));
  if(dock){
   const pair=el('div',undefined,'proof-pair');
   dock.replaceChildren(pair,el('p',proof.verified?proof.reason:'尚无定论 · '+proof.reason));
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
 $('listMode').setAttribute('aria-pressed',String(m==='list'));
 $('radialMode').setAttribute('aria-pressed',String(m==='radial'));
 $('graphMode').setAttribute('aria-pressed',String(m==='graph'));
 const cards=$('cards');cards.classList.toggle('hidden',m!=='list');
 $('graph').classList.toggle('hidden',m==='list'||!view?.items.length);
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
function renderGraph(){
 if(mode==='list'||!view)return;
 $('graph').querySelector('.map-proof')?.remove();
 FishMemoryMap.render($('graph'),view,{select:showDetail,selectEdge:edge=>showEdge(edge,$('graph').querySelector('.cluster-frame')),leaveDetail:closeGraphDetail,selectTopic:path=>{topic=path;offset=0;load();},selected,collapsed,shape:mode==='radial'?'radial':'tree',motion:motionEnabled});
}
function closeGraphDetail(){
 detailTicket++;selected=null;historyPath=null;
 for(const card of $('cards').children)card.removeAttribute('aria-current');
 renderGraph();resetDetail();reader('detail');
}
async function showDetail(path){if(busy)return;document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';const key=view.viewId,selectedWorkspace=workspace,ticket=++detailTicket;selected=path;historyPath=path;for(const c of $('cards').children)c.setAttribute('aria-current',String(c.dataset.memoryPath===path));renderGraph();reader('detail');$('detail').replaceChildren(el('p','正在读取这条记忆…','muted'));try{const r=await api('detail',{viewId:key,path});if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;reader('detail');const p=$('detail');p.replaceChildren();p.classList.remove('detail-reveal');void p.offsetWidth;p.classList.add('detail-reveal');if(r.status!=='ready'){p.append(el('h2',r.status==='needs_revision'?'原话有更正':'这条记忆暂不可用'),el('p',r.message??'请刷新列表，查看当前可用内容。'));return;}const historyButton=el('button','后来改了什么','file-history-button');historyButton.onclick=()=>{historyPath=path;historyDate=null;reader('history');renderHistory();showFirstMatchingChange();showHistory();};p.append(historyButton);if(workspace==='own'&&!r.identityProfile&&r.provenance?.kind!=='role_card'){const a=el('a','查看经历沿革','file-history-button');a.href='/library#experience/'+view.snapshotId+'/'+path;p.append(a);}
if(r.provenance?.sourceKind==='external-exported-memory-not-original-chat')p.append(el('p','导入的是旧记忆副本，下方保存的是导出文字，并非原始聊天逐字记录。','notice'));
if(r.provenance?.kind==='portable_import')p.append(el('p','这条记忆从交换文件导入。下方是文件保留的依据；说话人和聊天现场尚未核实。','notice'));
const review=r.provenance?.semanticReview;
if(review?.categoryEvidence?.length){const sources=new Map(r.originals.map(o=>[o.eventId,o.text]));const quotes=review.categoryEvidence.filter(q=>originalContains(sources.get(q.sourceId),q.quote));if(quotes.length){const why=el('details');why.className='category-evidence';why.append(el('summary','为什么归入「'+r.topic+'」'));for(const q of quotes){const who={export_head:'摘录前一句',export_reply:'摘录中的回话',user:'用户原话',assistant:'伙伴回话'}[q.speaker];if(who)why.append(el('strong',who));why.append(el('blockquote',q.quote));}p.append(why);}}
const relations=(view.links??[]).filter(e=>e.from===path||e.to===path);if(relations.length){const group=el('details',undefined,'related-memories');group.append(el('summary','相关记忆 · '+relations.length+' 条线索'));for(const edge of relations){const title=edge.from===path?edge.toTitle:edge.fromTitle;const b=el('button','核对依据 · '+shortTitle(title));b.onclick=()=>showEdge(edge);group.append(b,el('small',FishMemoryMap.relationDescription(edge)));}p.append(group);}p.append(el('span',r.identityProfile?'伙伴身份':r.topic,'chip'),el('h2',r.title),el('div',r.body,'prose'),el('hr',undefined,'divider'),el('h3',`当时的原话 · ${r.originals.length} 份`));for(const o of r.originals){const block=el('div',undefined,'source');block.append(el('small','保存的原话'),el('p',originalText(o),'prose'));if(o.eventId){const info=el('details',undefined,'source-reference');info.append(el('summary','查看来源编号'),el('p',o.eventId));block.append(info);}if(workspace==='own'&&o.mediaCount){const a=el('a','查看这段原话的附件（'+o.mediaCount+'）');a.href='/library#media/'+encodeURIComponent(o.eventId);block.append(a);}p.append(block);}if(innerWidth<=900){p.focus({preventScroll:true});p.scrollIntoView({behavior:motionEnabled?'smooth':'instant',block:'start'});}}catch(e){if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;$('detail').replaceChildren(el('h2','暂时没能读到这条记忆'),el('p','请重新点选；仍不可用时，清空搜索后再试。','muted'));$('status').textContent=e.message;}}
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
}

function select(w){if(busy)return;workspace=w;window.FishWorkspace?.set(w);selected=null;detailTicket++;collapsed.clear();topic='';offset=0;$('search').value='';$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));$('exampleNotice').classList.toggle('hidden',w!=='example');load();}
const scopeRow=el('div',undefined,'history-scope'),scopeLabel=el('strong'),allHistory=el('button','全部记忆的历史');scopeLabel.id='historyScope';allHistory.id='allMemoryHistory';allHistory.className='hidden';allHistory.onclick=()=>{historyPath=null;renderHistory();showFirstMatchingChange();};scopeRow.append(scopeLabel,allHistory);scopeRow.hidden=true;$('historyPanel').prepend(scopeRow);
$('related').onchange=()=>{offset=0;load();};
$('own').onclick=()=>select('own');$('example').onclick=$('emptyExample').onclick=()=>select('example');$('listMode').onclick=()=>setMode('list');$('radialMode').onclick=()=>{setMode('radial');renderGraph();};$('graphMode').onclick=()=>{setMode('graph');renderGraph();};function search(){offset=0;if($('search').value.trim())mode='list';load();}$('searchForm').onsubmit=e=>{e.preventDefault();search();};$('findMemory').onclick=search;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search();}};$('clear').onclick=()=>{topic='';offset=0;$('search').value='';load();};$('next').onclick=()=>{offset=view.nextOffset;load();};$('previous').onclick=()=>{offset=Math.max(0,offset-graphLimit);load();};$('closeDialog').onclick=()=>$('changeDialog').classList.add('hidden');load();
$('graphLimit').onchange=()=>{graphLimit=Number($('graphLimit').value);offset=0;load();};
$('similarLinks').onchange=()=>load();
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

$('detailTab').onclick=()=>reader('detail');$('historyTab').onclick=()=>{reader('history');renderHistory();showFirstMatchingChange();showHistory();showDatedChanges();};$('olderHistory').onclick=()=>{reader('history');showHistory(true);};
if(location.hash==="#map")setMode("graph");

const datedHistory=el('section');
($('history').closest('.change-workspace')??$('history')).before(datedHistory);
async function showDatedChanges(){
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
  if(!more)historyRows=[];for(const h of result.history)if(!historyRows.some(old=>old.generation===h.generation))historyRows.push(h);historyRows.sort((a,b)=>b.generation-a.generation);historyLoaded=true;historyNext=result.nextOffset;renderHistory();if(historyRows.length&&$('changeDialog').classList.contains('hidden')&&$('historyTab').getAttribute('aria-pressed')==='true')showFirstMatchingChange();
 }catch(e){if(view?.viewId===key&&workspace===space){$('historyStatus').textContent=e.message+' 请再次点“变化记录”重试。';historyLoaded=false;}}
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
function renderHistory(){
 renderCalendar();
 if($('historyPanel').classList.contains('hidden'))return;
 const scopeTitle=historyPath?(view?.items.find(i=>i.path===historyPath)?.title??'这条记忆'):'全部记忆';
 $('historyScope').textContent=scopeTitle;scopeRow.hidden=!historyPath;$('allMemoryHistory').classList.toggle('hidden',!historyPath);
 $('historyDateLabel').textContent=historyDate??'';$('historyDateLabel').parentElement.hidden=!historyDate;
 const current=$('history').querySelector('[aria-current=true]')?.dataset.generation;
 $('clearHistoryDate').classList.toggle('hidden',!historyDate);$('history').replaceChildren();
 for(const h of historyRows){if(historyPath&&!h.changes.some(c=>c.path===historyPath))continue;if(historyDate&&FishHistoryCalendar.key(new Date(h.publishedAt))!==historyDate)continue;const b=el('button',undefined,'history-item');b.disabled=false;b.dataset.generation=h.generation;b.setAttribute('aria-current',String(b.dataset.generation===current));b.append(el('span',h.changes.map(c=>c.title).slice(0,2).join('、')+(h.changes.length>2?' 等':'')),el('small',formatTime(h.publishedAt)),el('small',(h.commit?h.commit.slice(0,8)+' · ':'')+h.changes.length+' 个文件'));b.onclick=()=>showChange(h);$('history').append(b);}
 datedHistory.hidden=!!historyPath;
 $('olderHistory').classList.toggle('hidden',historyNext===null);$('historyStatus').textContent=($('history').children.length || (!datedHistory.hidden && datedHistory.children.length))?'':historyDate?'这一天尚无符合筛选的可读变化。':'这一批没有符合筛选的可读变化，可继续载入更早记录。';
}
$('clearHistoryDate').onclick=()=>{historyDate=null;renderHistory();showFirstMatchingChange();};

$('completeActivity').onclick=async()=>{if(historyBusy||busy)return;reader('history');renderHistory();const key=view?.viewId;if(!key)return;$('completeActivity').disabled=true;try{if(!historyLoaded)await showHistory();for(let i=0;i<20&&historyNext!==null&&view?.viewId===key;i++){const before=historyNext;await showHistory(true);if(historyNext===before)break;}}finally{$('completeActivity').disabled=false;}if(view?.viewId===key)$('historyStatus').textContent=historyNext===null?'已载入这个浏览版本的全部可读变化。':'本次最多补入 60 个版本；可以继续补全，已读部分保留。';};
