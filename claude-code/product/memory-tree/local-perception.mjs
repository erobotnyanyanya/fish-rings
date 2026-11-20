// The daemon must have materialized model weights. Remote proxies and automatic pulls are not used.
async function local(path,body,signal){
 const timeout=AbortSignal.timeout(path==='chat'?120000:45000);
 const port=Number(process.env.FISH_RINGS_OLLAMA_PORT??11434);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('local_model_unavailable');
 const response=await fetch('http://127.0.0.1:'+port+'/api/'+path,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,timeout]):timeout});
 if(!response.ok)throw Error('local_model_unavailable');return response.json();
}
export async function installedModel(model,capability,signal){
 if(typeof model!=='string'||!model||model.length>160||/cloud|https?:/i.test(model))throw Error('local_model_unavailable');
 const data=await local('show',{model},signal);
 if(data.remote_model||data.remote_host||!Object.keys(data.model_info??{}).length||!data.capabilities?.includes(capability))throw Error('local_model_unavailable');
 return model;
}
export async function rankLocalPlans(model,query,quotes,signal){
 await installedModel(model,'embedding',signal);
 const input=model.split(':')[0]==='embeddinggemma'?['task: search result | query: '+query,...quotes.map(q=>'title: none | text: '+q)]:[query,...quotes];
 const batch=await local('embed',{model,input,truncate:false,options:process.env.FISH_RINGS_LOCAL_CPU==='1'?{num_gpu:0}:{}},signal);
 const vectors=batch.embeddings;
 if(!Array.isArray(vectors)||vectors.length!==quotes.length+1)throw Error('local_model_invalid');
 const [q,...other]=vectors;
 const norm=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0));
 if(!q.length||!vectors.every(v=>v.length===q.length&&v.every(Number.isFinite)&&norm(v)>0))throw Error('local_model_invalid');
 return other.map(v=>v.reduce((s,x,i)=>s+x*q[i],0)/(norm(v)*norm(q)));
}
// Reject flat, unchanged or discontinuous windows using pixels independent of the model.
export function actionWindow(samples,times){
 if(samples.length<3||times.length!==3)return false;
 const picked=times.map(time=>samples.reduce((a,b)=>Math.abs(a.time-time)<=Math.abs(b.time-time)?a:b));
 if(new Set(picked.map(s=>s.time)).size!==3)return false;
 const frames=picked.map(s=>{const rgb=Buffer.from(s.rgb,'base64'),gray=[];
  for(let i=0;i+2<rgb.length;i+=3)gray.push((rgb[i]*3+rgb[i+1]*6+rgb[i+2])/10);
  const mean=gray.reduce((sum,v)=>sum+v,0)/gray.length;
  return gray.map(x=>x-mean);
 });
 const n=frames[0].length;if(n<12||frames.some(f=>f.length!==n||f.reduce((sum,x)=>sum+x*x,0)/n<48))return false;
 const diffs=frames.slice(1).map((f,k)=>f.map((x,i)=>Math.abs(x-frames[k][i])));
 return diffs.every(delta=>delta.filter(x=>x>7).length>=Math.max(2,n*0.006)&&delta.filter(x=>x>45).length<n*0.7);
}
const actions={walking:'走路',pushing:'推车',riding:'骑车'};
export function checkedAction(result,times){
 const cues={walking:['person','alternating_steps'],pushing:['person','hand_on_cart','walking_beside'],riding:['person','astride','wheel_motion']};
 if(times.length!==3||times[0]>=times[1]||times[1]>=times[2]||!Object.hasOwn(actions,result?.action)||result.continuous!==true)return null;
 const evidence=result.evidence;
 if(!Array.isArray(evidence)||!evidence.every(x=>x&&[0,1,2].includes(x.frame)&&typeof x.detail==='string'&&x.detail.trim().length>=3&&x.detail.length<=140))return null;
 const details=evidence.map(x=>x.detail.replace(/\s+/gu,''));
 if(new Set(details).size<2||details.some(s=>/每帧可见依据|每帧可见|每帧的细节|具体描述/.test(s)))return null;
 // Walking beside a vehicle can include real footsteps. A conflicting, more specific
 // observation makes the label uncertain; it cannot establish the alternative action.
 const narrative=details.join('，');
 const beside=/(步行|行走|走).{0,6}车(旁|侧)|车(旁|的?一侧).{0,5}(步行|行走|走)/u.test(narrative);
 const handling=/手.{0,4}(推|扶|握).{0,5}车|扶着车把/u.test(narrative);
 const pushing=evidence.some(e=>['hand_on_cart','walking_beside'].includes(e.cue))||
  /推(?:着|行|动)(?:一辆|这辆|那辆)?(?:自行车|单车|手推车|车)/u.test(narrative)||(beside&&handling);
 const riding=evidence.some(e=>e.cue==='astride')||/跨(?:坐|骑)在|骑着(?:自行车|单车)/u.test(narrative);
 if((pushing&&result.action!=='pushing')||(riding&&result.action!=='riding'))return null;
 if(new Set(evidence.map(x=>x.frame)).size<2||!cues[result.action].every(c=>evidence.some(x=>x.cue===c)))return null;
 return {status:'observed',kind:'person',action:result.action,start:times[0],end:times[2],modelRead:true,
  text:'本机模型判断有人在'+actions[result.action]+'。'+evidence.map(e=>times[e.frame]+' 秒：'+e.detail).join('；')};
}
export async function readAction(model,images,times,signal,samples=[]){
 if(!actionWindow(samples,times))return null;
 const instruction='图中从左、中到右是同一视频三个时间点的画面，编号分别为0、1、2。只报告画面可见证据，用中文写细节。若切镜、主体不明、仅有移动方向或字幕提示，返回 action=unknown。walking 要看见交替迈步；pushing 要看见手推车且人步行在车旁；riding 要看见跨骑且车轮移动。返回 JSON {action: walking/pushing/riding/unknown,continuous:boolean,evidence:[{frame:0/1/2,cue:person/alternating_steps/hand_on_cart/walking_beside/astride/wheel_motion,detail:中文}]}。';
 const format={type:'object',required:['action','continuous','evidence'],properties:{action:{enum:['unknown','walking','pushing','riding']},continuous:{type:'boolean'},evidence:{type:'array',maxItems:5,items:{type:'object',required:['frame','cue','detail'],properties:{frame:{enum:[0,1,2]},cue:{enum:['person','alternating_steps','hand_on_cart','walking_beside','astride','wheel_motion']},detail:{type:'string'}}}}}};
 const data=await local('chat',{model,stream:false,format,options:{temperature:0,num_predict:320,...(process.env.FISH_RINGS_LOCAL_CPU==='1'?{num_gpu:0}:{})},messages:[{role:'user',content:instruction,images}]},signal);
 return checkedAction(JSON.parse(data.message.content),times);
}
