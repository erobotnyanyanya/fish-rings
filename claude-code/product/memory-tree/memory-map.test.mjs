import test from 'node:test';
import assert from 'node:assert/strict';
import './memory-map.js';
test('竖向单组计划抬高当前项，保留从左往右的顺序与两条依据',()=>{
 const items=['原约定','当前计划','待确认'].map((planRole,i)=>({path:String(i),topic:'码头',planRole}));
 const links=[{from:'0',to:'1',kind:'plan_change'},{from:'1',to:'2',kind:'plan_question'}];
 const tall=FishMemoryMap.clusters({items:[...items].reverse(),links},.55);
 const wide=FishMemoryMap.clusters({items,links},1.6);
 const [old,current,question]=tall.nodes;
 assert.ok(old.x<current.x&&current.x<question.x);
 assert.ok(current.y<old.y&&current.y<question.y);
 const labels=FishMemoryMap.placeNames(current.group,12,t=>t.length,2,current.group.y+36,new Set());
 assert.ok(labels.get(current.id).baseline<0);
 assert.ok(labels.get(old.id).baseline>0&&labels.get(question.id).baseline>0);
 assert.ok(tall.groups[0].height>wide.groups[0].height);
 assert.ok(wide.nodes.every(n=>n.y===wide.nodes[0].y));
 assert.deepEqual(tall.edges.map(e=>[e.a.id,e.b.id,e.kind]),links.map(e=>[e.from,e.to,e.kind]));
 for(const n of tall.nodes)assert.ok(n.y>n.group.y+n.radius&&n.y+n.radius<n.group.y+n.group.height);
});
test('按空间保留完整短名，缩放展开拥挤的名字，选中连线优先显示端点',()=>{
 const group={x:0,y:0,width:340,height:230,members:[
  {id:'a',x:55,y:66,title:'等退潮',radius:7},
  {id:'b',x:115,y:66,title:'潮位写进图注',radius:7},
  {id:'c',x:218,y:70,title:'白鹭等退潮',radius:7},
  {id:'d',x:215,y:130,title:'ISO100',radius:7}
 ]};
 const measure=t=>Array.from(t).reduce((w,c)=>w+(/[A-Za-z0-9]/.test(c)?.53:1),0);
 const fit=(font,ids=[])=>FishMemoryMap.placeNames(group,font,measure,2,42,new Set(ids));
 const far=fit(22),near=fit(10);
 assert.ok(far.has('a')&&far.has('c')&&far.has('d'));
 assert.ok(!far.has('b'));
 assert.ok(fit(22,['b']).has('b'));
 assert.equal(near.size,4);
 for(const [id,label] of far){
  const n=group.members.find(n=>n.id===id);
  assert.equal(label.width,measure(n.title)*22+4);
 }
 const nearBottom={...group,height:100,members:[{id:'e',x:100,y:85,title:'河边',radius:7}]};
 assert.ok(FishMemoryMap.placeNames(nearBottom,12,measure,2,40,new Set()).get('e').baseline<0);
});
test('topic tree preserves every leaf, supports nested collapse and does not invent source relations',()=>{
 const entries=[{path:'a',title:'看海',topic:'生活/旅行',kind:'memory'},{path:'b',title:'相机',topic:'兴趣/摄影',kind:'memory'},{path:'c',title:'另一次看海',topic:'生活/旅行',kind:'memory'}];
 const a=FishMemoryMap.layout(entries);assert.deepEqual(a.nodes.filter(x=>x.path).map(x=>x.path).sort(),['a','b','c']);
 assert.equal(a.edges.length,a.nodes.length-1);assert.equal(new Set(a.nodes.filter(x=>x.path).map(x=>x.y)).size,3);
 const b=FishMemoryMap.layout(entries,new Set(['topic:生活']));assert.deepEqual(b.nodes.filter(x=>x.path).map(x=>x.path),['b']);
 assert.ok(b.nodes.find(x=>x.id==='topic:生活').collapsed);assert.ok(a.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)));
});
test('compact map preserves exact topic paths and all leaves while keeping a bounded horizontal depth',()=>{
 const entries=Array.from({length:50},(_,i)=>({path:String(i),title:'经历 '+i,topic:i%2?'生活/旅行/海边':'兴趣/摄影/构图',kind:'memory'}));
 const a=FishMemoryMap.layout(entries,new Set(),{compact:true});assert.equal(a.nodes.filter(n=>n.path).length,50);assert.ok(a.nodes.every(n=>n.depth<=2));assert.ok(a.width<700);assert.ok(a.height>2000);
 assert.ok(a.nodes.some(n=>n.label==='生活/旅行/海边'));const b=FishMemoryMap.layout(entries,new Set(['topic:生活/旅行/海边']),{compact:true});assert.equal(b.nodes.filter(n=>n.path).length,25);assert.ok(b.nodes.filter(n=>n.path).every(n=>n.item.topic==='兴趣/摄影/构图'));
});
test('selecting a memory retains the user viewport and keyboard focus (DOM contract, not a rendered screenshot)',()=>{
 const oldDocument=globalThis.document;
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.events={};}
  setAttribute(k,v){this.attributes[k]=String(v);}
  getAttribute(k){return this.attributes[k];}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  addEventListener(type,fn){this.events[type]=fn;}
  getBoundingClientRect(){return {width:1000};}
  setPointerCapture(){}
  querySelectorAll(){return this.children.flatMap(n=>[...(n.dataset.nodeId?[n]:[]),...n.querySelectorAll()]);}
  focus(){document.activeElement=this;}
 }
 globalThis.document={activeElement:null,createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t)};
 try{
  const parent=new Element('div'),view={viewId:'same-view',items:[{path:'a',title:'旅行',topic:'生活',kind:'memory'}],links:[]};
  const select=selected=>FishMemoryMap.render(parent,view,{select,selected});
  FishMemoryMap.render(parent,view,{select});parent.children[1].children[0].onclick();
  const svg=parent.children[0].children[0];
  svg.events.pointerdown({target:{closest:()=>null},clientX:50,clientY:20,pointerId:1});
  svg.events.pointermove({clientX:110,clientY:45});svg.events.pointerup();
  parent.children[0].scrollTop=120;parent.children[0].scrollLeft=84;parent.children[0].events.scroll();
  const moved=svg.getAttribute('viewBox'),leaf=parent.querySelectorAll().find(n=>n.dataset.nodeId==='memory:a');leaf.focus();
  leaf.events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(parent.children[0].children[0].getAttribute('viewBox'),moved);
  assert.equal(parent.children[0].scrollTop,120);assert.equal(parent.children[0].scrollLeft,84);assert.equal(document.activeElement.dataset.nodeId,'memory:a');assert.notEqual(document.activeElement,leaf);
 }finally{globalThis.document=oldDocument;}
});

test('大库总图直接保留同组平级的命名记忆，连线仍以两条记忆为端点',()=>{
 const groups=[{key:'A',family:'兴趣',name:'摄影'},{key:'B',family:'技能',name:'摄影'}];
 const items=Array.from({length:100},(_,i)=>({path:'memory/'+i,title:'同一地点的记录 '+i,topic:'旧分类',browseGroupKey:i%2?'A':'B'}));
 const links=[{kind:'shared_source',from:'memory/1',to:'memory/3'},{kind:'reviewed_relation',from:'memory/3',to:'memory/2'}];
 const m=FishMemoryMap.clusters({items,groups,links});
 assert.deepEqual(m.groups.map(g=>[g.family,g.name,g.members.length]),[['兴趣','摄影',50],['技能','摄影',50]]);
 assert.deepEqual(new Map(m.nodes.map(n=>[n.id,n.title])),new Map(items.map(i=>[i.path,i.title])));
 assert.deepEqual(m.edges.map(e=>[e.a.id,e.b.id]),links.map(e=>[e.from,e.to]));
});
test('radial map retains all real topics and memories, including collapsed branches',()=>{const entries=Array.from({length:50},(_,i)=>({path:String(i),title:'合成 '+i,topic:'主题/'+i%5,kind:'memory',characterCount:i*50}));const m=FishMemoryMap.radial(entries);assert.equal(m.nodes.filter(n=>n.path).length,50);assert.equal(m.edges.length,m.nodes.length-1);assert.ok(m.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)&&n.x>=0&&n.x<=m.width&&n.y>=0&&n.y<=m.height));const hidden=FishMemoryMap.radial(entries,new Set(['topic:主题/0']));assert.equal(hidden.nodes.filter(n=>n.path).length,40);});

test('grouped map keeps true topic frames separate from readable-source edges and settles inside bounds',()=>{
 const items=Array.from({length:50},(_,i)=>({path:String(i),title:'合成 '+i,topic:'主题/'+i%4,kind:i===0?'identity':'memory',characterCount:i*250}));
 const m=FishMemoryMap.clusters({items,links:[{from:'1',to:'2',kind:'shared_source',count:1},{from:'2',to:'1',kind:'shared_source',count:1},{from:'3',to:'missing',kind:'shared_source'},{from:'4',to:'4',kind:'shared_source'},{from:'5',to:'6',kind:'guessed'}]});
 assert.equal(m.nodes.length,50);assert.equal(m.groups.length,5);assert.equal(m.edges.length,1);assert.ok(m.groups.some(g=>g.key==='伙伴身份'));
 for(let i=0;i<180;i++)FishMemoryMap.relax(m);
 for(const n of m.nodes){assert.ok(Number.isFinite(n.x)&&Number.isFinite(n.y));assert.ok(n.x>=n.group.x&&n.x<=n.group.x+n.group.width);assert.ok(n.y>=n.group.y&&n.y<=n.group.y+n.group.height);assert.ok(Math.hypot(n.vx,n.vy)<.1);}
 const n=m.nodes[1];n.x=n.group.x+25;n.held=true;const x=n.x;FishMemoryMap.relax(m);assert.equal(n.x,x);n.held=false;for(let i=0;i<90;i++)FishMemoryMap.relax(m);assert.ok(Math.abs(n.x-n.tx)<1);
});

test('圆点尺寸按已发布字节数分档，分类区分身份、外部资料、技能和日常记忆',()=>{
 const items=[
  {kind:'identity',fileBytes:511},{imported:true,fileBytes:512},
  {topic:'技能/构图',fileBytes:2048},{fileBytes:null}
 ].map((item,i)=>({path:String(i),title:'合成资料',topic:'兴趣/观察',characterCount:5000,...item}));
 const byPath=new Map(FishMemoryMap.clusters({items}).nodes.map(n=>[n.id,[n.fileKind,n.radius]]));
 assert.deepEqual(items.map(n=>byPath.get(n.path)),[['identity',7],['imported',11],['skill',16],['memory',8]]);
});
test('错落总图在重新排序后仍可找到同一个主题，分类之间留出可点击的空间',()=>{
 const items=['说话风格','兴趣爱好','厌恶与边界','人格与身份','技能与做法'].map((topic,i)=>({
  topic,path:'g'+i,title:['解释方式','观鸟','生活边界','做事习惯','照片整理'][i],kind:'memory'
 }));
 const first=FishMemoryMap.clusters({items});
 const again=FishMemoryMap.clusters({items:[...items].reverse()});
 assert.deepEqual(first.nodes.map(n=>[n.id,n.x,n.y]),again.nodes.map(n=>[n.id,n.x,n.y]));
 assert.ok(new Set(first.groups.map(g=>g.y)).size>1);
 for(const [i,a] of first.groups.entries())for(const b of first.groups.slice(i+1)){
  assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
 }
 assert.equal(first.edges.length,0);
});

test('相同数量的邻近分类框在宽画布和窄画布上都错开中心',()=>{
 const items=Array.from({length:160},(_,i)=>({path:'m'+i,topic:'组'+i%8,title:'一条合成记忆'}));
 for(const aspect of [.65,1.45,2.5]){
  const {groups}=FishMemoryMap.clusters({items},aspect);
  for(const [i,a] of groups.entries())for(const b of groups.slice(i+1)){
   const dx=Math.abs((a.x+a.width/2)-(b.x+b.width/2));
   const dy=Math.abs((a.y+a.height/2)-(b.y+b.height/2));
   const w=Math.min(a.width,b.width),h=Math.min(a.height,b.height);
   if(dx<w*1.39)assert.ok(dy>=h*.24);
   if(dy<h*1.39)assert.ok(dx>=w*.21);
  }
 }
});
test('大小库图中的分类、记忆和面积都有界，打开单条记忆时也有居中留白',()=>{
 for(const size of [1,3,2000]){
  const items=Array.from({length:size},(_,i)=>({path:'p'+i,topic:'主题'+i%37,title:'记忆'+i,characterCount:i*5}));
  const model=FishMemoryMap.clusters({items});
  assert.equal(model.nodes.length,size);
  for(const g of model.groups){
   assert.ok(g.x>=0&&g.y>=0&&g.x+g.width<=model.width&&g.y+g.height<=model.height);
   assert.ok(g.members.every(n=>n.x>=g.x&&n.x<=g.x+g.width&&n.y>=g.y+30&&n.y<=g.y+g.height-22));
  }
  assert.ok(model.nodes.every(n=>n.x>=0&&n.x<=model.width&&n.y>=0&&n.y<=model.height));
  if(size===1){
   const g=model.groups[0];
   assert.equal(g.x+g.width/2,model.width/2);
   assert.equal(g.y+g.height/2,model.height/2);
  }
 }
});
