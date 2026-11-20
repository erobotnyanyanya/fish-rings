import {spawn} from 'node:child_process';
import {mkdtemp,rm,stat,readdir,readFile} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {subjectAt,subjectSampleIndices} from '../../../dist/plugin/claude-code/product/memory-tree/video-subjects.js';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {videoCues} from '../../../dist/plugin/claude-code/product/memory-tree/video-cues.js';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {selectHighlights,sampleRate} from '../../../dist/plugin/claude-code/product/memory-tree/video-highlights.js';
import {recorderSamples,recorderSubtitles} from './recorder-film.mjs';

const timeout=90000, maxVideo=24*1024*1024;
function command(program,args,{signal,limit=1024*1024,cwd,partialSearch=false,input}={}){
 const stop=AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])]);
 return new Promise((resolve,reject)=>{
  const child=spawn(program,args,{signal:stop,windowsHide:true,cwd,stdio:[input?'pipe':'ignore','pipe','pipe']});
  const stdout=[],stderr=[];let a=0,b=0,overflow=false,spawnError;
  child.on('error',err=>{spawnError=err;});
  if(input){child.stdin.on('error',()=>{});child.stdin.end(input);}
  function receive(chunk,chunks,length){if(length>limit){overflow=true;child.kill();}else chunks.push(chunk);}
  child.stdout.on('data',chunk=>receive(chunk,stdout,a+=chunk.length));child.stderr.on('data',chunk=>receive(chunk,stderr,b+=chunk.length));
  child.on('close',code=>{
   if(spawnError?.code==='ENOENT')return reject(Error('visit_tools'));
   if(stop.aborted||overflow||(code!==0&&!(partialSearch&&code===1&&a>0)))return reject(Error(stop.aborted?'visit_timeout':'visit_media'));
   resolve({out:Buffer.concat(stdout),err:Buffer.concat(stderr).toString('utf8')});
  });
 });
}
import {installedModel,readAction,actionWindow} from './local-perception.mjs';
const ytdlp=()=>process.env.FISH_RINGS_YTDLP||'yt-dlp';
const ffmpeg=()=>process.env.FISH_RINGS_FFMPEG||'ffmpeg';
const common=['--ignore-config','--no-cache-dir','--encoding','utf-8','--no-plugin-dirs','--no-remote-components','--ignore-no-formats-error','--no-progress','--socket-timeout','10','--retries','0','--extractor-retries','0'];
export async function searchPublicVideos(platform,query,signal){
 if(!['youtube','bilibili'].includes(platform))throw Error('catalog_invalid');
 // B站's flat search only carries numeric identifiers. Resolve its public listings
 // for titles and BV identifiers; for YouTube the flat listing includes both.
 const bili=platform==='bilibili';
 const searchArgs=bili?['--skip-download','--ignore-errors']:['--flat-playlist'];
 const fields='%(.{id,title,uploader,channel,description,duration,is_live})j';
 const {out}=await command(ytdlp(),[...common,...searchArgs,'--print',fields,'--',(bili?'bilisearch4:':'ytsearch6:')+query],{signal,limit:2000000,partialSearch:bili});
 const rows=out.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)).filter(x=>!x.is_live&&(!Number.isFinite(x.duration)||x.duration<=900));
 const response=bili?{data:{result:rows.map(v=>({bvid:v.id,title:v.title,author:v.uploader,description:v.description}))}}:
  {items:rows.map(v=>({id:{videoId:v.id},snippet:{title:v.title,channelTitle:v.channel||v.uploader,description:v.description}}))};
 return videoCatalog(platform,response,query).items;
}

async function timelineSamples(path,signal) {
 const pixelsPerFrame=32*18*3, maximum=900*sampleRate;
 // round=up associates a frame with the first playback slot at or after its PTS.
 // One extra slot distinguishes an overlength file from a complete 15-minute film.
 const filter='fps='+sampleRate+':round=up:eof_action=pass,scale=32:18,format=rgb24,showinfo=checksum=0';
 const {out,err}=await command(ffmpeg(),['-hide_banner','-nostdin','-xerror','-loglevel','info','-copyts','-start_at_zero','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm','-threads','1','-i',path,'-map','0:v:0','-an','-sn','-dn','-vf',filter,'-frames:v',String(maximum+1),'-fps_mode','passthrough','-f','rawvideo','pipe:1'],{signal,limit:(maximum+1)*pixelsPerFrame});
 const count=out.length/pixelsPerFrame;
 if(!Number.isInteger(count)||count<1||count>maximum)throw Error('visit_no_evidence');
 // Use presentation timestamps from this same filter output. A leading audio
 // track can place the first visible frame later than the start of the film.
 const times=Array.from(err.matchAll(/\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:\s*([\d.e+-]+)/g),match=>Number(match[1]));
 if(times.length!==count||times.some((time,i)=>!Number.isFinite(time)||time<0||time>=900||(i>0&&time<=times[i-1])))throw Error('visit_no_evidence');
 const samples=times.map((time,i)=>({time,rgb:out.subarray(i*pixelsPerFrame,(i+1)*pixelsPerFrame).toString('base64')}));
 return samples;
}

function detectorConfig(){
 const root=process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'FishRings','vision');
 const python=process.env.FISH_RINGS_VISION_PYTHON||(root&&join(root,'py','Scripts','python.exe'));
 const model=process.env.FISH_RINGS_VISION_MODEL||(root&&join(root,'ssd.onnx'));
 return python&&model&&existsSync(python)&&existsSync(model)?{python,model}:null;
}

async function detectWindows(path,signal,samples,indices,config){
 const selector=indices.map(index=>'eq(n,'+index+')').join('+');
 const filter="fps="+sampleRate+":round=up:eof_action=pass,select='"+selector+"',scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,format=rgb24,showinfo=checksum=0";
 const stride=320*180*3;
 const args=['-hide_banner','-nostdin','-xerror','-loglevel','info','-copyts','-start_at_zero','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm','-threads','1','-i',path,'-map','0:v:0','-an','-sn','-dn','-vf',filter,'-fps_mode','passthrough','-f','rawvideo','pipe:1'];
 const {out,err}=await command(ffmpeg(),args,{signal,limit:Math.max(1024*1024,stride*indices.length)});
 const times=Array.from(err.matchAll(/\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:\s*([\d.e+-]+)/g),m=>Number(m[1]));
 if(out.length!==stride*indices.length||times.length!==indices.length||times.some((time,i)=>time!==samples[indices[i]].time))throw Error('visit_no_evidence');
 const script=fileURLToPath(new URL('./visual-detector.py',import.meta.url));
 const result=await command(config.python,['-I',script,config.model],{signal,input:out,limit:1024*1024});
 const rows=JSON.parse(result.out.toString('utf8'));
 if(!Array.isArray(rows)||rows.length!==times.length)throw Error('visit_no_evidence');
 return times.map((time,i)=>{
  const thumb=Buffer.alloc(32*18*3);
  for(let y=0;y<18;y++)for(let x=0;x<32;x++){
   const offset=i*stride+((y*10+5)*320+x*10+5)*3;
   out.copy(thumb,(y*32+x)*3,offset,offset+3);
  }
  return {time,backdrop:thumb.toString('base64'),detections:rows[i]};
 });
}

export async function visualTimeline(path,signal,cues,interest,{requireDetector=false}={}){
 const samples=await timelineSamples(path,signal), config=detectorConfig();
 if(!config){
  if(requireDetector)throw Error('vision_not_installed');
  return {samples,state:'not_installed'};
 }
 try{
  const candidates=selectHighlights(samples,cues,interest);
  const indices=subjectSampleIndices(samples,candidates);
  return {samples,state:'measured',sights:await detectWindows(path,signal,samples,indices,config)};
 }catch(error){
  signal?.throwIfAborted();
  if(requireDetector)throw error;
  return {samples,state:'failed'};
 }
}

export function visitHighlights(timeline,cues,interest){
 const sights=new Map((timeline.sights??[]).map(s=>[s.time,{...s,backdrop:Buffer.from(s.backdrop,'base64')}]));
 const subjects=new Map([...sights.keys()].map(time=>[time,subjectAt(sights,time)]));
 return selectHighlights(timeline.samples,cues,interest,subjects).map(frame=>{
  if(frame.subject)return frame;
  const text=timeline.state==='not_installed'?'这台主机尚未配置本机主体识别。':timeline.state==='failed'?'这次主体识别未完成。':'这一刻没有连续的主体识别记录。';
  return {...frame,subject:{status:'unavailable',start:frame.time,end:frame.time,text}};
 });
}

export async function sampleVideoFile(path,signal,cues=[],interest=''){
 const timeline=await visualTimeline(path,signal,cues,interest);
 const frames=visitHighlights(timeline,cues,interest);
 const model=process.env.FISH_RINGS_ACTION_MODEL;
 if(!model)return frames;
 try{await installedModel(model,'vision',signal);}catch{signal?.throwIfAborted();return frames.map(f=>({...f,actionAssessment:'本机动作模型未就绪。'}));}
 for(const frame of frames){
  const t=frame.time, end=timeline.samples.at(-1).time;
  const times=[Math.max(0, t-0.75),t,Math.min(end,t+0.75)];
  if(times[0]>=t||times[2]<=t){frame.actionAssessment='片段边缘没有三个不同时间点。';continue;}
  if(!actionWindow(timeline.samples,times)){frame.actionAssessment='画面静止、过于单一或有明显切镜，动作待核。';continue;}
  try{
   const inputs=times.flatMap(time=>['-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm','-threads','1','-ss',String(time),'-i',path]);
   const size=process.env.FISH_RINGS_LOCAL_CPU==='1'?'224:144':'384:240';
   const strips=times.map((_,i)=>'['+i+':v]scale='+size+':force_original_aspect_ratio=decrease,pad='+size+':(ow-iw)/2:(oh-ih)/2,setsar=1[v'+i+']');
   const filter=[...strips,'[v0][v1][v2]hstack=inputs=3[strip]'].join(';');
   const {out}=await command(ffmpeg(),['-hide_banner','-loglevel','error','-nostdin',...inputs,'-filter_complex',filter,'-map','[strip]','-an','-sn','-frames:v','1','-c:v','mjpeg','-f','image2pipe','pipe:1'],{signal,limit:500000});
   if(!out.length)throw Error('visit_no_evidence');
   const action=await readAction(model,[out.toString('base64')],times,signal,timeline.samples);if(action)frame.subject=action;
   frame.actionAssessment=action?'已逐帧核对动作线索。':'这三帧不足以判定具体动作。';
  }catch{signal?.throwIfAborted();frame.actionAssessment='本机未完成动作辨认，可回看原片。';}
 }
 return frames;
}

export const streetFilmId='street-subjects-v1';
export const streetSubtitles=`WEBVTT

00:00:01.000 --> 00:00:05.500
小林正在骑自行车，注意摄影构图。

00:00:07.000 --> 00:00:11.000
小林正在骑自行车，注意摄影构图。

00:00:17.000 --> 00:00:20.000
他把球递给了朋友。
`;
let streetTimeline;
export function streetRecorderWatch(item,signal,interest){
 signal?.throwIfAborted();
 if(!streetTimeline){
  const tape=JSON.parse(gunzipSync(readFileSync(new URL('./street-observations.json.gz',import.meta.url))).toString('utf8'));
  const film=readFileSync(new URL('./street-subjects-v1.webm',import.meta.url));
  if(createHash('sha256').update(film).digest('hex')!==tape.filmSha256)throw Error('visit_no_evidence');
  streetTimeline=tape.timeline;
 }
 return visitHighlights(streetTimeline,videoCues(streetSubtitles),interest);
}
export function streetRecorderSearch(platform,query){
 const title='街头摄影：观察行人与公交车的运动',author='本地合成片场';
 const response=platform==='bilibili'?{data:{result:[{bvid:'BV1xx411c7sA',title,author}]}}:
  {items:[{id:{videoId:'StreetRec01'},snippet:{title,channelTitle:author}}]};
 return videoCatalog(platform,response,query).items;
}

async function publicCaptions(dir,url,signal) {
 try {
  const shorter=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(18000)]);
  await command(ytdlp(),[...common,'--no-playlist','--skip-download','--write-subs','--sub-langs','zh-Hans,zh-CN,zh,en','--sub-format','vtt/srt/json','-o','captions.%(ext)s','--',url],{cwd:dir,signal:shorter});
  const files=(await readdir(dir)).filter(n=>/^captions\.(zh-Hans|zh-CN|zh|en)\.(vtt|srt|json)$/.test(n));
  for(const name of files.sort((a,b)=>Number(a.includes('.en.'))-Number(b.includes('.en.')))){
   const path=join(dir,name);
   if((await stat(path)).size>1000000)continue;
   const cues=videoCues(await readFile(path,'utf8'));
   if(cues.length)return cues;
  }
 }catch{signal?.throwIfAborted();}
 return [];
}
export async function watchPublicVideo(item,signal,interest=item.matched?.join(" ")??""){
 const dir=await mkdtemp(join(tmpdir(),'fish-rings-video-'));
 try{
  const file=join(dir,'clip.media');
  await command(ytdlp(),[...common,'--no-playlist','--no-part','--max-filesize',String(maxVideo),'--match-filter','!is_live & duration<=900','-f','bv*[height<=360][ext=mp4][protocol=https]/b[height<=480][ext=mp4][protocol=https]/bv*[height<=480][ext=webm][protocol=https]','--no-simulate','-o','clip.media','--',item.url],{cwd:dir,signal});
  const info=await stat(file).catch(()=>null);if(!info||info.size>maxVideo||!info.size)throw Error('visit_media');
  const cues=await publicCaptions(dir,item.url,signal);
  return await sampleVideoFile(file,signal,cues,interest);
 }finally{await rm(dir,{force:true,recursive:true});}
}

// The offline recorder produces actual RGB samples. Its entries never link out to a public video.
export function recorderSearch(platform,query){return videoCatalog(platform,null,query).items;}
export function recorderWatch(item,signal,interest=item?.matched?.join(' ')??'海边摄影'){
 signal?.throwIfAborted();
 return selectHighlights(recorderSamples(),videoCues(recorderSubtitles),interest);
}

