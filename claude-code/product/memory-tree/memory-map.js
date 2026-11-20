(function(){
 'use strict';
 function relationDescription(e){if(e.kind==='shared_quote')return '两端含有同一段引文';const parts=[];if(e.kind==='similar_words')return '词语线索（不是已确认关系）：'+(e.terms??[]).join('、');if(e.kind==='reviewed_relation')parts.push(({rescheduled:'同一计划改期',same_topic:'同一主题',continues:'后续进展',contradicts:'说法有冲突'}[e.relation]??'已核对的关联')+' · '+(e.relations?.map(r=>r.reason).join('；')||e.reason));if(e.kind==='imported_reference'||e.evidenceKinds?.includes('imported_reference'))parts.push('导出资料里已有的引用');if(e.sharedSourceCount)parts.push('共用 '+e.sharedSourceCount+' 段保存的原话');else if(e.kind==='shared_source')parts.push('共用保存的原话');return parts.join(' · ');}
 function layout(items,collapsed=new Set(),{compact=false}={}){
  const root={id:'root',label:'我们的记忆',kind:'root',depth:0,children:[]},map=new Map([['root',root]]);
  for(const item of items){
   const parts=item.kind==='identity'?['伙伴身份']:compact?[item.topic||'未分类']:(item.topic||'未分类').split('/');let parent=root,path='';
   for(const part of parts){path+=(path?'/':'')+part;const id='topic:'+path;let n=map.get(id);
    if(!n){n={id,label:part,kind:'topic',depth:parent.depth+1,children:[],parent};map.set(id,n);parent.children.push(n);}parent=n;}
   parent.children.push({id:'memory:'+item.path,label:item.title,kind:item.kind??'memory',path:item.path,depth:parent.depth+1,parent,item,children:[]});
  }
  const nodes=[],edges=[];let row=0;
  function visit(n){
   nodes.push(n);const children=collapsed.has(n.id)?[]:n.children;
   if(children.length){for(const c of children){visit(c);edges.push({from:n,to:c});}n.y=(children[0].y+children.at(-1).y)/2;}
   else n.y=60+row++*66;
   n.x=(compact?40:70)+n.depth*(compact?180:214);n.collapsed=collapsed.has(n.id);
  }
  visit(root);return {nodes,edges,width:Math.max(compact?600:700,...nodes.map(n=>n.x+210)),height:Math.max(420,row*66+70)};
 }
 function radial(items,collapsed=new Set()){
  const model=layout(items,collapsed,{compact:true}),root=model.nodes[0],topics=model.nodes.filter(n=>n.kind==='topic');
  const size=Math.max(720,Math.min(1500,660+items.length*14)),cx=size/2,cy=size/2;
  root.x=cx;root.y=cy;let angle=-Math.PI/2;const total=topics.reduce((sum,n)=>sum+Math.max(2,n.collapsed?1:n.children.length),0);
  for(const topic of topics){const weight=Math.max(2,topic.collapsed?1:topic.children.length),span=2*Math.PI*weight/Math.max(1,total),middle=angle+span/2;
   topic.x=cx+Math.cos(middle)*size*.23;topic.y=cy+Math.sin(middle)*size*.23;
   const leaves=model.nodes.filter(n=>n.parent===topic);for(const [i,n]of leaves.entries()){const a=angle+span*(i+.5)/leaves.length,r=size*(.34+(i%2)*.055);n.x=cx+Math.cos(a)*r;n.y=cy+Math.sin(a)*r;}angle+=span;
  }
  return {...model,width:size,height:size};
 }
 function render(parent,view,{select,selectTopic,selectEdge,selected=null,collapsed=new Set(),shape='tree',motion=true}={}){
  if(shape==='radial')return clusterRender(parent,view,{select,selectTopic,selectEdge,selected,motion});
  parent.fishCluster?.stop();parent.fishCluster=null;
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs={},text)=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
  const saved=parent.fishMapState,focused=document.activeElement?.dataset?.nodeId;
  parent.fishMapObserver?.disconnect();parent.replaceChildren();const isRadial=shape==='radial',model=isRadial?radial(view.items,collapsed):layout(view.items,collapsed,{compact:true}),frame=document.createElement('div');frame.className='branch-frame'+(isRadial?' radial-frame':'');
  const drawing=s('svg',{width:model.width+40,height:model.height,viewBox:'0 0 '+model.width+' '+model.height,role:'group','aria-label':'可展开的主题记忆树；滚动查看更多，Tab 选择节点，Enter 打开，空白处可拖动'}),group=s('g');drawing.append(group);
  for(const edge of model.edges){const a=edge.from,b=edge.to;group.append(s('path',{d:isRadial?'M'+a.x+','+a.y+' L'+b.x+','+b.y:'M'+a.x+','+a.y+' C'+(a.x+110)+','+a.y+' '+(b.x-110)+','+b.y+' '+b.x+','+b.y,class:'branch-line'}));}
  if(selected)for(const edge of view.links??[]){if(edge.from!==selected&&edge.to!==selected)continue;const a=model.nodes.find(n=>n.path===edge.from),b=model.nodes.find(n=>n.path===edge.to);if(a&&b)group.append(s('path',{d:'M'+a.x+','+a.y+' Q'+(Math.max(a.x,b.x)+70)+','+(a.y+b.y)/2+' '+b.x+','+b.y,class:'source-link'}));}
  for(const n of model.nodes){
   const isBranch=n.kind==='topic'||n.kind==='root',g=s('g',{class:'branch-node '+n.kind+(n.path===selected?' selected':''),transform:'translate('+n.x+','+n.y+')',tabindex:'0',role:'button','aria-label':n.label+(isBranch?'，'+(n.collapsed?'展开':'收起'):'，查看原话')});
   if(isBranch)g.setAttribute('aria-expanded',String(!n.collapsed));
   const radius=n.kind==='root'?16:isBranch?10:Math.min(15,7+Math.sqrt(n.item?.characterCount??n.item?.preview?.length??0)/3);
   g.append(s('rect',{x:isRadial?-55:-22,y:-25,width:isRadial?110:190,height:isRadial?64:50,rx:10,class:'node-hit'}),s('circle',{r:isRadial?radius:n.kind==='root'?14:isBranch?8:7,class:'node-dot'}));
   if(n.kind==='root')g.append(s('circle',{r:21,class:'root-ring'}),s('circle',{r:29,class:'root-ring'}));
   g.append(s('text',{x:isRadial?0:n.kind==='root'?38:18,y:isRadial?31:5,'text-anchor':isRadial?'middle':'start',class:'node-title'},n.label.length>(isRadial?8:12)?n.label.slice(0,isRadial?7:11)+'…':n.label),s('title',{},n.label));
   if(isBranch&&n.children.length)g.append(s('text',{x:isRadial?0:18,y:isRadial?46:22,'text-anchor':isRadial?'middle':'start',class:'node-count'},n.collapsed?'展开 '+n.children.length+' 项':'收起'));
   const open=()=>{if(isBranch){collapsed.has(n.id)?collapsed.delete(n.id):collapsed.add(n.id);render(parent,view,{select,selected,collapsed,shape});const next=[...parent.querySelectorAll('[data-node-id]')].find(x=>x.dataset.nodeId===n.id);next?.focus();}else select(n.path);};
   g.dataset.nodeId=n.id;g.addEventListener('click',open);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});group.append(g);
  }
  frame.append(drawing);parent.append(frame);
  const restore=saved?.viewId===view.viewId&&saved.shape===shape;
  let box=restore?{...saved.box}:{x:-20,y:0,w:model.width+40,h:model.height},drag;
  const fitLabels=()=>{if(!isRadial)return;const bounds=drawing.getBoundingClientRect(),scale=Math.min(bounds.width/box.w,bounds.height/box.h);if(scale>0){frame.style.setProperty('--map-label-size',Math.max(16,11/scale)+'px');frame.style.setProperty('--map-count-size',Math.max(13,10/scale)+'px');}};
  const apply=()=>{drawing.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));fitLabels();parent.fishMapState={viewId:view.viewId,shape,box:{...box},scrollTop:frame.scrollTop??0,scrollLeft:frame.scrollLeft??0};};
  if(isRadial&&typeof ResizeObserver!=='undefined'){parent.fishMapObserver=new ResizeObserver(fitLabels);parent.fishMapObserver.observe(frame);}
  frame.addEventListener('scroll',()=>{if(parent.fishMapState){parent.fishMapState.scrollTop=frame.scrollTop;parent.fishMapState.scrollLeft=frame.scrollLeft;}});
  const zoom=f=>{const w=Math.max(280,Math.min(model.width*3,box.w*f)),h=w*model.height/(model.width+40);box={x:box.x+(box.w-w)/2,y:box.y+(box.h-h)/2,w,h};apply();};
  drawing.addEventListener('pointerdown',e=>{if(e.target.closest('.branch-node'))return;drag={x:e.clientX,y:e.clientY,box:{...box}};drawing.setPointerCapture(e.pointerId);});
  drawing.addEventListener('pointermove',e=>{if(!drag)return;const scale=drag.box.w/drawing.getBoundingClientRect().width;box.x=drag.box.x-(e.clientX-drag.x)*scale;box.y=drag.box.y-(e.clientY-drag.y)*scale;apply();});
  const stop=()=>{drag=null;};drawing.addEventListener('pointerup',stop);drawing.addEventListener('pointercancel',stop);
  drawing.addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();zoom(e.deltaY>0?1.12:.88);}},{passive:false});
  const controls=document.createElement('div');controls.className='map-controls';
  for(const[label,action]of [['放大',()=>zoom(.8)],['缩小',()=>zoom(1.25)],['适合窗口',()=>{box={x:-20,y:0,w:model.width+40,h:model.height};apply();}]]){
   const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;controls.append(b);
  }
  const hint=document.createElement('span');hint.textContent=isRadial?'拖动空白处移动 · Ctrl + 滚轮缩放':'点主题展开 · 滚动查看更多';controls.append(hint);parent.append(controls);apply();if(restore){frame.scrollTop=saved.scrollTop??0;frame.scrollLeft=saved.scrollLeft??0;}if(focused)[...parent.querySelectorAll('[data-node-id]')].find(n=>n.dataset.nodeId===focused)?.focus({preventScroll:true});
 }
 // Independent layout for our topic + shared-source projection. A box denotes
 // membership; only supplied, visible shared-source edges become connections.
 function clusters(view){
  const buckets=new Map();
  for(const item of view.items){const key=view.group&&item.browseGroupKey?JSON.parse(item.browseGroupKey).at(-1):item.kind==='identity'?'伙伴身份':item.topic||'未分类';if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(item);}
  const groups=[],nodes=[],ordered=[...buckets].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0]));
  let y=40,rowHeight=0,x=40;const rowWidth=Math.max(680,Math.sqrt(view.items.length||1)*135);
  for(const [key,items]of ordered){
   const rings=Math.ceil((Math.sqrt(1+4*(items.length-1)/3)-1)/2),width=view.overview?220:Math.max(180,rings*138+110),height=view.overview?34+items.length*44:width+18;
   if(x>40&&x+width>rowWidth){x=40;y+=rowHeight+52;rowHeight=0;}
   const group={key,count:items.length,topic:items[0].topic||'',x,y,width,height};groups.push(group);
   items.forEach((item,i)=>{const ring=i?Math.ceil((Math.sqrt(1+4*i/3)-1)/2):0,first=1+3*(ring-1)*ring,angle=ring?(i-first)/Math.min(6*ring,items.length-first)*Math.PI*2+ring*.35:0,tx=view.overview?x+28:x+width/2+Math.cos(angle)*ring*68,ty=view.overview?y+32+i*44:y+height/2+10+Math.sin(angle)*ring*68;nodes.push({id:item.path,item,group,radius:Math.min(23,9+Math.sqrt(item.characterCount||0)/9),tx,ty,x:tx+((i%3)-1)*22,y:ty+(i%2?18:-18),vx:0,vy:0});});
   x+=width+52;rowHeight=Math.max(rowHeight,height);
  }
  const byId=new Map(nodes.map(n=>[n.id,n])),seen=new Set(),edges=[];
  for(const edge of view.links??[]){const a=byId.get(edge.from),b=byId.get(edge.to),key=[edge.from,edge.to].sort().join('\0');if(!['shared_source','shared_quote','imported_reference','reviewed_relation','similar_words'].includes(edge.kind)||!a||!b||a===b||seen.has(key))continue;seen.add(key);edges.push({a,b,proof:edge.proof,from:edge.from,to:edge.to,count:edge.count,kind:edge.kind,sharedSourceCount:edge.sharedSourceCount,evidenceKinds:edge.evidenceKinds,relations:edge.relations,terms:edge.terms??[],relation:edge.relation,reason:edge.reason});}
  return {groups,nodes,edges,width:Math.max(320,...groups.map(g=>g.x+g.width+40)),height:Math.max(280,...groups.map(g=>g.y+g.height+40))};
 }
 function relax(model){
  for(const n of model.nodes){if(n.held)continue;n.vx+=(n.tx-n.x)*.035;n.vy+=(n.ty-n.y)*.035;}
  const cells=new Map();
  for(const n of model.nodes){const cx=Math.floor(n.x/96),cy=Math.floor(n.y/96);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const other of cells.get((cx+dx)+','+(cy+dy))??[]){if(n.group!==other.group)continue;let x=n.x-other.x,y=n.y-other.y,d=Math.hypot(x,y);if(d<.01){x=1;y=.5;d=Math.hypot(x,y);}const gap=n.radius+other.radius+24;if(d>=gap)continue;const push=(gap-d)*.16;if(!n.held){n.vx+=x/d*push;n.vy+=y/d*push;}if(!other.held){other.vx-=x/d*push;other.vy-=y/d*push;}}const key=cx+','+cy;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(n);}
  for(const n of model.nodes){if(n.held)continue;n.vx*=.7;n.vy*=.7;n.x+=n.vx;n.y+=n.vy;const g=n.group;n.x=Math.max(g.x+n.radius+12,Math.min(g.x+g.width-n.radius-12,n.x));n.y=Math.max(g.y+n.radius+30,Math.min(g.y+g.height-n.radius-24,n.y));}
  return model;
 }
 // Each overview node opens one real browsing group. Crossing lines retain a
 // representative verified pair from the displayed page, so a click can open both sources.
 function groupOverview(view){
  const items=view.groups.map(g=>({path:g.key,title:g.name,topic:g.family,kind:'group',characterCount:0,count:g.count}));
  const edges=new Map();
  for(const proof of view.links??[]){
   if(!proof.fromGroup||!proof.toGroup||proof.fromGroup===proof.toGroup||proof.kind==='similar_words')continue;
   const pair=JSON.stringify([proof.fromGroup,proof.toGroup].sort());
   if(!edges.has(pair))edges.set(pair,{...proof,from:proof.fromGroup,to:proof.toGroup,proof});
  }
  return {viewId:view.viewId+'-groups',overview:true,items,links:[...edges.values()]};
 }
 function clusterRender(parent,view,{select,selectTopic,selectEdge,selected,motion=true}){
  const key=view.viewId+'|'+view.items.map(n=>n.path).join('|');
  if(parent.fishCluster?.key===key){parent.fishCluster.selection(selected);return;}
  parent.fishCluster?.stop();parent.fishMapObserver?.disconnect();parent.fishMapState=null;parent.replaceChildren();
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs={},text)=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
  const model=clusters(view),frame=document.createElement('div');frame.className='branch-frame cluster-frame';
  const svg=s('svg',{role:'group','aria-label':'按主题分组的记忆图，节点可拖动，Tab 和 Enter 查看内容'}),world=s('g');svg.append(world);frame.append(svg);parent.append(frame);
  for(const g of model.groups){const box=s('g',{class:'memory-group'}),label=s('text',{x:g.x+12,y:g.y-12,role:view.overview?'img':'button',tabindex:view.overview?-1:0,'aria-label':'集中浏览主题：'+g.key},g.key+' · '+g.count);const choose=()=>{if(!view.group&&!view.overview)selectTopic?.(g.topic);};label.addEventListener('click',e=>{e.stopPropagation();choose();});label.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});box.append(s('rect',{x:g.x,y:g.y,width:g.width,height:g.height,rx:4}),label,s('title',{},g.key+' · '+g.count+(view.overview?' 个分类':' 条记忆')));world.append(box);}
  const edgeElements=model.edges.map(e=>{const line=s('line',{class:'memory-reference '+e.kind});line.append(s('title',{},relationDescription(e)));line.classList.add('inspect-edge');line.setAttribute('role','button');line.setAttribute('aria-label','核对依据：'+relationDescription(e));line.onclick=ev=>{ev.stopPropagation();selectEdge?.(e.proof??e);};line.setAttribute('tabindex','0');line.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();selectEdge?.(e.proof??e);}}; world.append(line);return {e,line};});
  const elementById=new Map();let selectedPath=selected,hover=null,animation=null,remaining=0,drag=null,pan=null,stopped=false;
  const reducedQuery=matchMedia('(prefers-reduced-motion: reduce)');let reduced=reducedQuery.matches,moving=motion&&!reduced,onscreen=true,lastFrame=0,phase=0;const activeNodes=new Set();
  let box={x:0,y:0,w:model.width,h:model.height};
  const paint=(time=0)=>{let count=0;activeNodes.clear();for(const [i,n]of model.nodes.entries()){const visible=n.x>=box.x&&n.x<=box.x+box.w&&n.y>=box.y&&n.y<=box.y+box.h;const drift=moving&&time&&visible&&count++<120&&!n.held&&!drag&&!pan;const amplitude=view.overview?Math.min(4,box.w/320):Math.min(12,box.w/180);n.px=n.x+(drift?Math.sin(time/2100+i*1.7)*amplitude:0);n.py=n.y+(drift?Math.cos(time/2600+i*.9)*amplitude:0);const node=elementById.get(n.id),transform='translate('+n.px+','+n.py+')';if(node?.getAttribute('transform')!==transform)node?.setAttribute('transform',transform);if(drift)activeNodes.add(n.id);}for(const {e,line}of edgeElements){if(time&&!activeNodes.has(e.a.id)&&!activeNodes.has(e.b.id))continue;line.setAttribute('x1',e.a.px);line.setAttribute('y1',e.a.py);line.setAttribute('x2',e.b.px);line.setAttribute('y2',e.b.py);}};
  const emphasize=()=>{const active=hover??selectedPath,neighbors=new Set([active]);for(const {e,line}of edgeElements){const hit=e.a.id===active||e.b.id===active;line.classList.toggle('connected',hit);line.classList.toggle('dimmed',!!active&&!hit);if(hit){neighbors.add(e.a.id);neighbors.add(e.b.id);}}for(const [id,node]of elementById){node.classList.toggle('selected',id===selectedPath);node.classList.toggle('neighbor',!!active&&neighbors.has(id));node.classList.toggle('dimmed',!!active&&!neighbors.has(id));node.setAttribute('aria-pressed',String(id===selectedPath));}};
  const tick=time=>{animation=null;if(stopped||document.hidden||!onscreen)return;if(time-lastFrame>=32){lastFrame=time;if(remaining>0){relax(model);remaining--;}paint(moving?time:0);}if(remaining>0||moving)animation=requestAnimationFrame(tick);};
  const schedule=()=>{if(animation===null&&!stopped&&!document.hidden&&onscreen&&(moving||remaining>0))animation=requestAnimationFrame(tick);};
  const settle=()=>{if(reduced||!moving){for(let i=0;i<45;i++)relax(model);remaining=0;paint();return;}remaining=24;schedule();};
  const visibility=()=>{if(document.hidden&&animation!==null){cancelAnimationFrame(animation);animation=null;}else schedule();};document.addEventListener('visibilitychange',visibility);
  const media=()=>{reduced=reducedQuery.matches;moving=motion&&!reduced;if(!moving){if(animation!==null)cancelAnimationFrame(animation);animation=null;settle();}else schedule();};reducedQuery.addEventListener('change',media);
  const point=e=>{const matrix=svg.getScreenCTM();if(!matrix)return null;return new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());};
  for(const n of model.nodes){
   const node=s('g',{class:'cluster-node '+(n.item.kind==='identity'?'identity':'memory'),role:'button',tabindex:0,'aria-label':n.item.title+'，'+n.group.key+'，查看内容和原话'});node.dataset.memoryPath=n.id;
   if(view.overview){node.dataset.atlasGroup=n.id;node.setAttribute('aria-label',n.item.title+'，'+n.item.count+' 条，打开分类');}
   node.append(s('circle',{r:n.radius+10,class:'cluster-hit'}),s('circle',{r:n.radius+5,class:'cluster-selection'}),n.item.kind==='identity'?s('circle',{r:n.radius,class:'cluster-dot'}):s('rect',{x:-n.radius,y:-n.radius*.64,width:n.radius*2,height:n.radius*1.28,rx:4,class:'cluster-dot'}),s('text',view.overview?{x:17,y:5,'text-anchor':'start'}:{y:n.radius+19,'text-anchor':'middle'},Array.from(n.item.title.replace(/^(和主人|与主人|和群友|群聊|私聊|主人)\s*[：:]\s*/u,'')).slice(0,view.overview?12:9).join('')+(view.overview?' · '+n.item.count:'')),s('title',{},n.item.title+'\n'+n.group.key));world.append(node);elementById.set(n.id,node);
   node.addEventListener('pointerenter',()=>{hover=n.id;emphasize();});node.addEventListener('pointerleave',()=>{hover=null;emphasize();});node.addEventListener('focus',()=>{hover=n.id;emphasize();});node.addEventListener('blur',()=>{hover=null;emphasize();});
   node.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.stopPropagation();drag={n,startX:e.clientX,startY:e.clientY,moved:false};node.setPointerCapture(e.pointerId);});
   node.addEventListener('pointermove',e=>{if(drag?.n!==n)return;if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5&&!drag.moved)return;const p=point(e);if(!p)return;drag.moved=true;n.held=true;n.x=Math.max(n.group.x+n.radius+12,Math.min(n.group.x+n.group.width-n.radius-12,p.x));n.y=Math.max(n.group.y+n.radius+30,Math.min(n.group.y+n.group.height-n.radius-24,p.y));n.vx=n.vy=0;settle();paint();});
   const release=e=>{if(drag?.n!==n)return;node.dataset.dragged=String(drag.moved);n.held=false;drag=null;if(node.hasPointerCapture(e.pointerId))node.releasePointerCapture(e.pointerId);settle();};node.addEventListener('pointerup',release);node.addEventListener('pointercancel',release);
   node.addEventListener('click',e=>{e.stopPropagation();if(node.dataset.dragged==='true'){node.dataset.dragged='false';return;}select(n.id);});node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(n.id);}});
  }
  const apply=()=>{svg.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));const r=svg.getBoundingClientRect(),scale=Math.min(r.width/box.w,r.height/box.h)||1;frame.style.setProperty('--cluster-label-size',Math.max(13,11/scale)+'px');frame.classList.toggle('overview-scale',!view.overview&&scale<.65);frame.classList.toggle('atlas-graph',!!view.overview);frame.classList.toggle('dense-labels',!view.overview&&scale*62<112&&model.nodes.length>12);for(const n of model.nodes)elementById.get(n.id).querySelector('.cluster-hit').setAttribute('r',scale<.4?n.radius+10:Math.max(n.radius+10,12/scale));};
  const zoom=(factor,anchor)=>{const p=anchor??{x:box.x+box.w/2,y:box.y+box.h/2},w=Math.max(220,Math.min(model.width*3,box.w*factor)),ratio=w/box.w;box={x:p.x-(p.x-box.x)*ratio,y:p.y-(p.y-box.y)*ratio,w,h:box.h*ratio};apply();};
  svg.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('[role="button"]'))return;const p=point(e);if(!p)return;pan={p,box:{...box}};svg.setPointerCapture(e.pointerId);});
  svg.addEventListener('pointermove',e=>{if(!pan)return;const r=svg.getBoundingClientRect(),scale=Math.min(r.width/pan.box.w,r.height/pan.box.h);if(!scale)return;const p=point(e);if(p){box.x-=p.x-pan.p.x;box.y-=p.y-pan.p.y;apply();}});
  svg.addEventListener('pointerup',()=>pan=null);svg.addEventListener('pointercancel',()=>pan=null);
  svg.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY>0?1.1:1/1.1,point(e));},{passive:false});
  const controls=document.createElement('div');controls.className='map-controls';for(const[label,action]of [['放大',()=>zoom(.8)],['缩小',()=>zoom(1.25)],['适合窗口',()=>{box={x:0,y:0,w:model.width,h:model.height};apply();}]]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;controls.append(b);}frame.append(controls);
  const legend=document.createElement('p');legend.className='map-legend';legend.textContent=view.overview?'点分类看记忆 · 连线可核对本页两端原话':'框：主题 · 节点大小：字数\n蓝线：共源或已核对的关联 · 金色虚线：词语线索' ;frame.append(legend);
  const observer=new ResizeObserver(apply);observer.observe(frame);const visibilityObserver=new IntersectionObserver(entries=>{onscreen=entries[0]?.isIntersecting??false;visibility();if(onscreen)schedule();else if(animation!==null){cancelAnimationFrame(animation);animation=null;}});visibilityObserver.observe(frame);parent.fishCluster={key,selection:path=>{selectedPath=path;emphasize();},motion:value=>{motion=value;media();},stop:()=>{stopped=true;if(animation!==null)cancelAnimationFrame(animation);observer.disconnect();visibilityObserver.disconnect();document.removeEventListener('visibilitychange',visibility);reducedQuery.removeEventListener('change',media);}};
  paint();apply();emphasize();settle();
 }
 globalThis.FishMemoryMap={layout,radial,render,clusters,relax,relationDescription,groupOverview};
})();
