export type Box = [number,number,number,number]; // top, left, bottom, right
export type Detection = {label:number; confidence:number; box:Box};
export type Sight = {time:number; detections:Detection[]; backdrop:Buffer};
type Anchor = {time:number; box:Box; confidence:number; rgb:string};
export type VisualSubject = {
 status:'observed'|'uncertain'|'unavailable'; text:string; start:number; end:number;
 kind?:string; action?:string; anchors?:Anchor[];
};

// Only categories with a local positive and a confusing negative have a diary name.
// The model has a larger vocabulary; its raw guesses do not become facts.
const labels=new Map([[1,'人'],[6,'公交车']]);
const unknown=(time:number,text:string):VisualSubject=>({status:'uncertain',text,start:time,end:time});
const center=(b:Box)=>[(b[1]+b[3])/2,(b[0]+b[2])/2];
const area=(b:Box)=>(b[3]-b[1])*(b[2]-b[0]);

function backgroundAgrees(a:Sight,b:Sight,boxes:Box[]) {
 let used=0,difference=0;
 for(let y=0;y<18;y++) for(let x=0;x<32;x++){
  if(boxes.some(q=>(y+.5)/18>=q[0]-.03&&(y+.5)/18<=q[2]+.03&&(x+.5)/32>=q[1]-.03&&(x+.5)/32<=q[3]+.03))continue;
  const index=(y*32+x)*3;
  for(let k=0;k<3;k++)difference+=Math.abs(a.backdrop[index+k]-b.backdrop[index+k]);
  used++;
 }
 return used>=100&&difference/(3*used)<12;
}

// Compare the interior of the two boxes in their own coordinates. A cut to
// a different-looking subject can otherwise pass the position/background checks.
function appearanceAgrees(a:Sight,old:Box,b:Sight,now:Box) {
 const offset=(box:Box,x:number,y:number)=>{
  const col=Math.min(31,Math.floor(32*(box[1]+(box[3]-box[1])*x)));
  const row=Math.min(17,Math.floor(18*(box[0]+(box[2]-box[0])*y)));
  return (row*32+col)*3;
 };
 let difference=0;
 for(let y=1;y<=5;y++)for(let x=1;x<=5;x++){
  const i=offset(old,x/6,y/6),j=offset(now,x/6,y/6);
  for(let k=0;k<3;k++)difference+=Math.abs(a.backdrop[i+k]-b.backdrop[j+k]);
 }
 return difference/(25*3)<45;
}

export function subjectAt(sights:ReadonlyMap<number,Sight>,time:number):VisualSubject {
 const last=sights.get(time);
 if(!last)return unknown(time,'这一刻没有足够的主体画面。');
 const recent=[sights.get(time-1),sights.get(time-.5),last];
 const candidates=last.detections.filter(d=>labels.has(d.label)&&d.confidence>=.78);
 if(!candidates.length)return unknown(time,'没看清是谁或是什么，动作也留待核对。');
 // Ambiguous scenes may contain more than one plausible track. Do not guess
 // which actor performed an action or reconnect a track across an occlusion.
 if(candidates.length!==1)return unknown(time,'有多个可能的主体，还分不清要跟踪哪一个。');
 const label=candidates[0].label,kind=labels.get(label)!;
 const anchors:Anchor[]=[];
 for(const shot of recent){
  if(!shot)return unknown(time,'连续画面还不够，暂时无法确认主体。');
  const options=shot.detections.filter(d=>d.label===label&&d.confidence>=.50);
  if(options.length!==1||options[0].confidence<.78)return unknown(time,'前后画面的主体不够明确，可能有遮挡、切镜或同类主体。');
  const d=options[0];
  if(area(d.box)<.012||area(d.box)>.75)return unknown(time,'主体太小或太近，缺少足够的对照。');
  anchors.push({time:shot.time,box:d.box,confidence:d.confidence,rgb:shot.backdrop.toString('base64')});
 }
 const [a,b,c]=anchors.map(v=>center(v.box));
 for(let i=1;i<3;i++){
  const [old,now]=anchors.slice(i-1,i+1).map(v=>v.box);
  const ratio=area(now)/area(old);
  const [ox,oy]=center(old),[nx,ny]=center(now);
  if(ratio<.65||ratio>1.55||Math.hypot(nx-ox,ny-oy)>.14||
    !backgroundAgrees(recent[i-1]!,recent[i]!,[old,now])||!appearanceAgrees(recent[i-1]!,old,recent[i]!,now))return unknown(time,'镜头或主体变化太大，没法把前后动作连起来。');
 }
 const dx=c[0]-a[0],dy=c[1]-a[1];
 const axis=Math.abs(dx)>=Math.abs(dy)?0:1;
 const direction=c[axis]-a[axis];
 let action='动作未定';
 if(Math.abs(direction)>=.035 && Math.abs(direction)>=1.6*Math.abs(c[1-axis]-a[1-axis]) &&
   (b[axis]-a[axis])*Math.sign(direction)>=.005 && (c[axis]-b[axis])*Math.sign(direction)>=.005){
  action=axis===0?(dx>0?'向右移动':'向左移动'):(dy>0?'向下移动':'向上移动');
 }
 const noun=kind==='人'?'一个人':'一辆公交车';
 const text=action==='动作未定'?'连续画面里能辨认出'+noun+'，具体动作还看不清。':noun+'在画面中'+action+'。';
 return {status:'observed',kind,action,text,start:time-1,end:time,anchors};
}

export function subjectSampleIndices(samples:{time:number}[],highlights:{time:number}[]){
 const indices=new Set<number>();
 const anchors=new Set(highlights.map(h=>samples.findIndex(s=>s.time===h.time)).filter(i=>i>=0));
 // Bound inference independently of duration, including the first and last picture.
 for(let i=0;i<25;i++)anchors.add(Math.round((samples.length-1)*i/24));
 for(const anchor of anchors)for(let i=Math.max(0,anchor-2);i<=anchor;i++)indices.add(i);
 return [...indices].sort((a,b)=>a-b);
}
