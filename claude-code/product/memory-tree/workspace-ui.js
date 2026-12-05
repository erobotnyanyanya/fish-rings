(()=>{
 if(!window.fishNavigate){
  try{document.body.classList.toggle('motion-paused',localStorage.getItem('fish-motion')==='off');}catch{}
 }
 const toggle=document.getElementById('navToggle');
 if(toggle){
  const nav=document.getElementById('taskNav');
  toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  nav.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&toggle.getAttribute('aria-expanded')==='true'&&toggle.getClientRects().length){
    toggle.setAttribute('aria-expanded','false');toggle.focus();
   }
  });
 }
 const supported=new Set(['/','/memory','/manage','/agency','/companion','/talk','/dsh']);
 const params=new URLSearchParams((window.FISH_ROUTE_HASH||location.hash).slice(1));
 let selected=params.get('workspace')==='example'?'example':'own';
 const navigation=[...document.querySelectorAll('.rail a')].map(link=>({link,href:link.getAttribute('href')}));
 function set(value,channel){
  selected=value==='example'?'example':'own';
  for(const {link,href} of navigation){
   const [path,fragment]=href.split('#');
   if(!supported.has(path))continue;
   const destination=new URLSearchParams(fragment);
   if(selected==='example')destination.set('workspace','example');
   if(path==='/agency'&&channel&&channel!=='local')destination.set('channel',channel);
   const hash=destination.toString();
   link.setAttribute('href',path+(hash?'#'+hash:''));
  }
  document.getElementById('own')?.setAttribute('aria-pressed',String(selected==='own'));
  document.getElementById('example')?.setAttribute('aria-pressed',String(selected==='example'));
  document.getElementById('exampleNotice')?.classList.toggle('hidden',selected!=='example');
 }
 // Keep error codes available to callers. Only the text presented on screen is translated.
 const errorMessages={
  source_unavailable:'这段原话现在无法查看。请刷新后重新选择来源。',
  library_stale:'记忆库已经更新，请刷新后再选择资料。',
  request_stale:'准备这次操作时资料发生了变化，请刷新后重新核对。',
  work_stale:'这项整理使用的资料已经改变，请重新选择原话。',
  maintenance_stale:'这份草稿的依据已经改变，请重新核对原话。',
  organization_quote_mismatch:'引用的文字和原话对不上。请重新选择要引用的句子。',
  panel_closed:'页面已关闭，请重新打开鱼的年轮。',
  panel_route_denied:'当前页面无法执行这项操作，请重新打开鱼的年轮。',
  'Failed to fetch':'连接中断了，请检查插件是否仍在运行。'
 };
 function errorMessage(message){
  if(Object.hasOwn(errorMessages,message))return errorMessages[message];
  if(typeof message==='string'&&/[\u3400-\u9fff]/u.test(message))return message;
  return '这项操作未完成。请刷新页面，查看最新状态。';
 }
 const relationNames={companion:'小鲸鱼写下的联系',progress:'同一件事的进展','follow-up':'原话引出的追问',similar:'相关'};
 function sourceLine(ref){
  const date=ref.at==null?null:new Date(typeof ref.at==='number'&&ref.at>=1e9&&ref.at<1e11?ref.at*1000:ref.at);
  const when=date&&Number.isFinite(+date)?new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'}).format(date):'日期未记录';
  return [ref.speaker||'说话人未记录',ref.timeKind==='note-saved'?'随手记写于':ref.timeKind==='turn-recorded'?'对话记录于':'',when].filter(Boolean).join(' · ');
 }
 function evidenceBlock(ref){
  const box=document.createElement('figure'),who=document.createElement('figcaption'),quote=document.createElement('blockquote');
  box.className='note-citation';who.textContent=sourceLine(ref);quote.textContent=ref.quote;box.append(who,quote);return box;
 }
 function chatOptions({sessions,qqOwnerSession}){
  const chats=sessions.filter(chat=>chat.enabled&&chat.workspace==='own'&&chat.id!==qqOwnerSession);
  return [new Option('主人 QQ 私聊',''),...chats.map((chat,index)=>new Option(chat.label||'本机聊天 '+(chats.length-index),chat.id))];
 }
function runDescription(run){
 const title=run.origin==='dream'?'自动整理':run.origin==='doctor'?'检查记忆':'整理';
 const reasons={steps:'完成 '+(run.steps??run.threshold??'设定数量的')+' 个助手步骤',compaction:'对话上下文已收起',manual:'手动发起'};
 const date=run.at!=null?new Date(run.at):null;
 return [date&&Number.isFinite(+date)?date.toLocaleString('zh-CN'):'日期未记录',title,reasons[run.trigger]].filter(Boolean).join(' · ');
}
 window.FishWorkspace={initial:selected,set,errorMessage,relationNames,sourceLine,evidenceBlock,chatOptions,runDescription};set(selected,params.get('channel'));
})();

(function startStarfield(){
 const canvas=document.createElement('canvas');
 const context=canvas.getContext('2d');
 if(!context)return;
 canvas.className='starfield';
 canvas.setAttribute('aria-hidden','true');
 document.body.prepend(canvas);

 // A shared sprite sheet caches the dots and halos separately. Each bright star
 // keeps its own halo size and opacity as it moves.
 const sheet=document.createElement('canvas');
 const brush=sheet.getContext('2d');
 if(!brush)return;
 const sprites=[];
 let sheetWidth=0,sheetHeight=0;
 function sprite(radius,stops){
  const size=Math.ceil(radius)*2;
  const entry={left:sheetWidth,size,radius,stops};
  sprites.push(entry);
  sheetWidth+=size;
  sheetHeight=Math.max(sheetHeight,size);
  return entry;
 }
 function dot(core,radius,color){
  return sprite(radius,[[0,color],[core/radius,color],[1,'transparent']]);
 }
 const distant=[dot(.55,1.2,'#abc4dd9e'),dot(.7,1.45,'#c1d8eeb4')];
 const close=dot(.95,1.7,'#c6dff6ce');
 const bright=[
  [3,'#f4faff','#8ccaff'],[2.3,'#fff0d7','#ebbd78'],[2,'#e2edff','#b2befa'],
 ].map(([core,color,tint])=>({
  core:dot(core,core+1,color),
  halo:sprite(26,[[0,tint+'ef'],[.13,tint+'ba'],[.34,tint+'68'],[.68,tint+'24'],[1,'transparent']]),
 }));
 sheet.width=sheetWidth*2;sheet.height=sheetHeight*2;
 function paintSheet(){
  brush.setTransform(2,0,0,2,0,0);
  brush.clearRect(0,0,sheetWidth,sheetHeight);
  for(const {left,size,radius,stops} of sprites){
   const x=left+size/2,y=size/2;
   const glow=brush.createRadialGradient(x,y,0,x,y,radius);
   for(const [position,color] of stops)glow.addColorStop(position,color);
   brush.fillStyle=glow;
   brush.fillRect(left,0,size,size);
  }
 }
 paintSheet();
 const stars=[];
 let width=1,height=1;
 const artWidth=1672,artHeight=941;
 const lanes=[
  [[-.08,.90],[.03,.83],[.16,.75],[.27,.65],[.38,.56],[.47,.36],[.59,.25],[.69,.235],[.78,.26],[.89,.15],[1.08,.09]],
  [[-.07,.89],[.15,.77],[.25,.68],[.42,.59],[.49,.49],[.54,.35],[.64,.29],[.75,.36],[.84,.27],[.94,.17],[1.08,.14]],
  [[-.05,.89],[.14,.83],[.32,.75],[.42,.70],[.53,.67],[.59,.61],[.65,.47],[.74,.39],[.83,.32],[.93,.22],[1.06,.16]]
 ];
 // Sample each painted ribbon once. Each sample stores both height and tangent.
 function sampleLane(points){
  const heights=[],angles=[];
  let segment=1;
  for(let step=0;step<=540;step++){
   const x=step/500-.04;
   while(segment<points.length-1 && points[segment][0]<x)segment++;
   const a=points[segment-1],b=points[segment],left=points[Math.max(0,segment-2)],right=points[Math.min(segment+1,points.length-1)];
   const span=b[0]-a[0],t=(x-a[0])/span,u=1-t;
   const slopeA=(b[1]-left[1])/(b[0]-left[0]),slopeB=(right[1]-a[1])/(right[0]-a[0]);
   heights.push((u*u*((1+2*t)*a[1]+t*span*slopeA)+t*t*((3-2*t)*b[1]-u*span*slopeB))*artHeight);
   if(step)angles.push(Math.atan2(heights[step]-heights[step-1],artWidth/500));
  }
  return {heights,angles};
 }
 const ribbons=lanes.map(sampleLane);
 // Original positions of the 48 luminous patches packed into the 8-column atlas.
 const grainCells=[121,324,98,147,76,102,52,128,251,129,205,122,301,77,277,154,130,299,250,226,153,325,96,283,298,127,257,252,103,51,78,227,79,305,249,280,302,300,179,281,97,304,279,225,101,282,120,104];
 const grainAtlas=new Image();
 // Midpoint Beziers meet with the same velocity. New control points stay
 // inside the original patch of sky, so the stars can wander indefinitely.
 function waypoint(radius){
  const angle=Math.random()*Math.PI*2,length=radius*Math.sqrt(Math.random());
  return {x:Math.cos(angle)*length,y:Math.sin(angle)*length};
 }
 function drift(radius,duration){
  const pivot=waypoint(radius);
  return {radius,duration:duration*(.85+.3*Math.random()),t:0,x:0,y:0,
   previous:{x:-pivot.x,y:-pivot.y},pivot,next:waypoint(radius)};
 }
 function advanceDrift(path,seconds){
  path.t+=seconds/path.duration;
  if(path.t>=1){
   path.t-=1;path.previous=path.pivot;path.pivot=path.next;path.next=waypoint(path.radius);
  }
  const before=.5*(1-path.t)**2,after=.5*path.t**2,middle=1-before-after;
  path.x=before*path.previous.x+middle*path.pivot.x+after*path.next.x;
  path.y=before*path.previous.y+middle*path.pivot.y+after*path.next.y;
 }
 // Diffuse light and bright cores occupy separate parts of the atlas. Each
 // core inherits its cluster's drift and adds a smaller path of its own.
 const starClusters=[
  {x:198,y:115,w:408,h:214,sourceY:386,path:drift(15,6.2)},
  {x:1068,y:604,w:325,h:127,sourceY:604,path:drift(12,7.5)},
  {x:132,y:408,w:140,h:126,sourceY:735,path:drift(8,8)}
 ];
 const focalStars=[
  [.177,.275,0],[.209,.242,0],[.229,.255,0],[.241,.215,0],[.263,.205,0],[.287,.187,0],[.311,.162,0],[.328,.168,0],
  [.681,.698,1],[.720,.703,1],[.751,.727,1],[.756,.721,1],[.793,.749,1],[.820,.744,1],[.100,.524,2],[.116,.502,2]
 ].map(([x,y,cluster],i)=>({x:x*artWidth,y:y*artHeight,cluster:starClusters[cluster],
  sx:i%6*72,sy:864+Math.floor(i/6)*72,path:drift(3+Math.random()*3,4+Math.random()*2)}));
 focalStars[3].halo={size:70,style:0,phase:1.2,period:11};
 focalStars[10].halo={size:63,style:1,phase:3.4,period:17};
 focalStars[14].halo={size:53,style:2,phase:2.1,period:13};
 const atlasUrl=getComputedStyle(document.body).getPropertyValue('--grain-atlas').trim();
 const atlasMatch=/^url\(["']?(.*?)["']?\)$/.exec(atlasUrl);
 if(atlasMatch)grainAtlas.src=atlasMatch[1];
 let seed=1841;
 const random=()=>(seed=seed*16807%2147483647)/2147483647;
 const grainColors=['#bdd9ff','#e2e8ff','#f2d1a7','#a7caff','#d3b5fa'];
 const motes=Array.from({length:115},()=>{
  const lane=ribbons[Math.floor(random()*3)],start=random(),speed=3.7+random()*5.6;
  const offset=(random()+random()-1)*.041,phase=random()*6.28,color=grainColors[Math.floor(random()*grainColors.length)];
  const shape=new Path2D(),count=2+Math.floor(random()*3);
  for(let i=0;i<count;i++){
   const x=random()*21,y=(random()-.5)*7,radius=.55+random()**2*1.95;
   shape.moveTo(x+radius*1.15*Math.cos(-.1),y+radius*1.15*Math.sin(-.1));
   shape.ellipse(x,y,radius*1.15,radius*.76,-.1,0,2*Math.PI);
   shape.closePath();
  }
  return {lane,start,speed,offset,phase,color,shape};
 });
 let skyTime=0;
 function drawMotes(){
  const scale=Math.max(width/artWidth,height/artHeight);
  context.save();
  context.translate((width-artWidth*scale)/2,(height-artHeight*scale)*.55);
  context.scale(scale,scale);
  if(grainAtlas.complete && grainAtlas.naturalWidth){
   const phase=(skyTime%9)/9;
   for(const age of [phase,(phase+.5)%1]){
    context.globalAlpha=1-Math.abs(2*age-1);
    if(context.globalAlpha===0)continue;
    const dx=45.9*(age-.5),dy=-21.15*(age-.5);
    for(let i=0;i<grainCells.length;i++){
     const cell=grainCells[i];
     context.drawImage(grainAtlas,i%8*64,Math.floor(i/8)*64,64,64,cell%27*64+dx,Math.floor(cell/27)*64+dy,64,64);
    }
   }
  }
  for(const mote of motes){
   const place=(mote.start+skyTime*mote.speed/artWidth)%1.08,x=place-.04;
   const pos=place*500,index=Math.min(539,Math.floor(pos)),fraction=pos-index;
   const {heights,angles}=mote.lane;
   const y=heights[index]+(heights[index+1]-heights[index])*fraction;
   context.save();
   context.translate(x*artWidth,y+artHeight*(mote.offset+.002*Math.sin(x*30+mote.phase)));
   context.rotate(angles[index]);context.fillStyle=mote.color;
   context.globalAlpha=.68+.25*Math.sin(x*39+mote.phase);
   context.fill(mote.shape);context.restore();
  }
  if(grainAtlas.complete && grainAtlas.naturalWidth){
   for(const cluster of starClusters){
    context.globalAlpha=1;
    context.drawImage(grainAtlas,0,cluster.sourceY,cluster.w,cluster.h,cluster.x+cluster.path.x,cluster.y+cluster.path.y,cluster.w,cluster.h);
   }
   for(const star of focalStars){
    const x=star.x+star.cluster.path.x+star.path.x,y=star.y+star.cluster.path.y+star.path.y;
    context.globalAlpha=1;
    context.drawImage(grainAtlas,star.sx,star.sy,72,72,x-36,y-36,72,72);
    if(star.halo){
     const {size,style,phase,period}=star.halo;
     context.globalAlpha=.14+.075*Math.sin(phase+skyTime*2*Math.PI/period);
     stamp(bright[style].halo,x,y,size);
    }
   }
  }
  context.restore();
 }
 function newStar(index){
  const near=index%3===0;
  const star={core:near?close:distant[index%2],x:Math.random()*width,y:Math.random()*height,
   speed:near?4.76:2.51,angle:Math.random()*Math.PI*2,turn:0,turnIn:0};
  if(index%23===0){
   const style=bright[(index/23)%bright.length];
   star.core=style.core;
   star.halo=style.halo;
   star.haloSize=2*(11+Math.random()*12+Math.random()**4*19);
   star.haloOpacity=.38+Math.random()*.37;
  }
  return star;
 }
 function stamp(sprite,x,y,size){
  context.drawImage(sheet,sprite.left*2,0,sprite.size*2,sprite.size*2,x-size/2,y-size/2,size,size);
 }
 function draw(){
  context.clearRect(0,0,width,height);
  drawMotes();
  for(const star of stars){
   if(star.halo){
    context.globalAlpha=star.haloOpacity;
    stamp(star.halo,star.x,star.y,star.haloSize);
    context.globalAlpha=1;
   }
   stamp(star.core,star.x,star.y,star.core.size);
  }
 }
 const lostSurfaces=new Set();
 function resize(force=false){
  const nextWidth=canvas.clientWidth,nextHeight=canvas.clientHeight;
  if(!nextWidth||!nextHeight||lostSurfaces.size){
   delete document.body.dataset.skyReady;
   return;
  }
  const scale=Math.min(devicePixelRatio,2,Math.sqrt(6000000/(nextWidth*nextHeight)));
  const pixelsWide=Math.round(nextWidth*scale),pixelsHigh=Math.round(nextHeight*scale);
  if(!force&&document.body.dataset.skyReady&&width===nextWidth&&height===nextHeight&&
     canvas.width===pixelsWide&&canvas.height===pixelsHigh)return;
  canvas.width=pixelsWide;canvas.height=pixelsHigh;
  context.setTransform(pixelsWide/nextWidth,0,0,pixelsHigh/nextHeight,0,0);
  for(const star of stars){star.x*=nextWidth/width;star.y*=nextHeight/height;}
  width=nextWidth;height=nextHeight;
  const count=Math.min(1400,Math.ceil(width*height/8000));
  if(stars.length>count)stars.length=count;
  while(stars.length<count)stars.push(newStar(stars.length));
  draw();
  document.body.dataset.skyReady='true';
 }
 function advance(star,seconds){
  star.turnIn-=seconds;
  if(star.turnIn<=0){
   star.turnIn=5+Math.random()*10;
   star.turn=(Math.random()-.5)*.15;
  }
  star.angle+=star.turn*seconds;
  const step=star.speed*seconds;
  star.x+=Math.cos(star.angle)*step;
  star.y+=Math.sin(star.angle)*step;
  const margin=(star.haloSize??star.core.size)/2;
  if(star.x < -margin)star.x=width+margin;
  if(star.x > width+margin)star.x=-margin;
  if(star.y < -margin)star.y=height+margin;
  if(star.y > height+margin)star.y=-margin;
 }
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let frame=0,lastTime=0;
 function tick(now){
  const elapsed=now-lastTime;
  if(elapsed>=32){
   const seconds=Math.min(elapsed,100)/1000;
   skyTime+=seconds;
   for(const cluster of starClusters)advanceDrift(cluster.path,seconds);
   for(const star of focalStars)advanceDrift(star.path,seconds);
   for(const star of stars)advance(star,seconds);
   draw();
   lastTime=now;
  }
  frame=requestAnimationFrame(tick);
 }
 function syncMotion(){
  document.body.classList.toggle('sky-suspended',document.hidden);
  if(!document.body.dataset.skyReady||document.hidden||reduced.matches||document.body.classList.contains('motion-paused')){
   cancelAnimationFrame(frame);
   frame=0;
  }else if(!frame){
   lastTime=performance.now();
   frame=requestAnimationFrame(tick);
  }
 }
 function refresh(){
  resize();
  syncMotion();
 }
 // The host can reveal or resize an existing panel without resizing its window.
 new ResizeObserver(refresh).observe(canvas);
 addEventListener('resize',refresh);
 addEventListener('pageshow',refresh);
 document.addEventListener('visibilitychange',refresh);
 for(const surface of [canvas,sheet]){
  surface.addEventListener('contextlost',()=>{lostSurfaces.add(surface);refresh();});
  surface.addEventListener('contextrestored',()=>{
   lostSurfaces.delete(surface);
   if(lostSurfaces.size)return;
   paintSheet();resize(true);syncMotion();
  });
 }
 reduced.addEventListener('change',syncMotion);
 new MutationObserver(syncMotion).observe(document.body,{attributes:true,attributeFilter:['class']});
 refresh();
 grainAtlas.addEventListener('load',()=>{if(!lostSurfaces.size)draw();},{once:true});
})();
