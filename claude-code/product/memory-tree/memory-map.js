(function(){
 'use strict';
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
 function render(parent,view,{select,selected=null,collapsed=new Set(),shape='tree'}={}){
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
 globalThis.FishMemoryMap={layout,radial,render};
})();
