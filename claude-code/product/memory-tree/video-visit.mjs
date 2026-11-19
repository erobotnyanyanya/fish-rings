import {spawn} from 'node:child_process';
import {mkdtemp,rm,stat,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {videoCues,attachVideoCues} from '../../../dist/plugin/claude-code/product/memory-tree/video-cues.js';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {observeFrames} from '../../../dist/plugin/claude-code/product/memory-tree/frame-observation.js';

const timeout=90000, maxVideo=24*1024*1024;
function command(program,args,{signal,limit=1024*1024,cwd,partialSearch=false}={}){
 const stop=AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])]);
 return new Promise((resolve,reject)=>{
  const child=spawn(program,args,{signal:stop,windowsHide:true,cwd,stdio:['ignore','pipe','pipe']});
  const stdout=[],stderr=[];let a=0,b=0,overflow=false,spawnError;
  child.on('error',err=>{spawnError=err;});
  function receive(chunk,chunks,length){if(length>limit){overflow=true;child.kill();}else chunks.push(chunk);}
  child.stdout.on('data',chunk=>receive(chunk,stdout,a+=chunk.length));child.stderr.on('data',chunk=>receive(chunk,stderr,b+=chunk.length));
  child.on('close',code=>{
   if(spawnError?.code==='ENOENT')return reject(Error('visit_tools'));
   if(stop.aborted||overflow||(code!==0&&!(partialSearch&&code===1&&a>0)))return reject(Error(stop.aborted?'visit_timeout':'visit_media'));
   resolve({out:Buffer.concat(stdout),err:Buffer.concat(stderr).toString('utf8')});
  });
 });
}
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

export async function sampleVideoFile(path,signal){
 // showinfo timestamps and RGB bytes come from the same selected frames, in display order.
 const filter="setpts=PTS-STARTPTS,select='isnan(prev_selected_t)+gte(t-prev_selected_t,3)',scale=32:18,format=rgb24,showinfo";
 const {out,err}=await command(ffmpeg(),['-hide_banner','-nostdin','-loglevel','info','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm','-threads','1','-i',path,'-t','18','-map','0:v:0','-an','-sn','-dn','-vf',filter,'-frames:v','6','-fps_mode','vfr','-f','rawvideo','pipe:1'],{signal});
 const frameSize=32*18*3,n=out.length/frameSize;
 if(!Number.isInteger(n)||n<1||n>6)throw Error('visit_no_evidence');
 const times=Array.from(err.matchAll(/\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:\s*([\d.e+-]+)/g),m=>Number(m[1])).slice(0,n);
 if(times.length!==n)throw Error('visit_no_evidence');
 const frames=times.map((time,i)=>({time,rgb:out.subarray(i*frameSize,(i+1)*frameSize).toString('base64')}));
 return describeVisit(frames);
}
function describeVisit(frames){
 const measured=observeFrames(frames,Math.max(.001,frames.at(-1).time+.001));
 return measured.map((f,i)=>({time:f.time,rgb:frames[i].rgb,text:f.color+'占画面 '+f.coverage+'%'+(f.patch?'，'+f.patch.color+'色块中心距左 '+f.patch.x+'%、距顶 '+f.patch.y+'%':'')+(f.largeChange?'；与前一张采样相比，画面明显变化':'')}));
}
export async function watchPublicVideo(item,signal){
 const dir=await mkdtemp(join(tmpdir(),'fish-rings-video-'));
 try{
  const file=join(dir,'clip.media');
  await command(ytdlp(),[...common,'--no-playlist','--no-part','--max-filesize',String(maxVideo),'--match-filter','!is_live & duration<=900','-f','bv*[height<=360][ext=mp4][protocol=https]/b[height<=480][ext=mp4][protocol=https]/bv*[height<=480][ext=webm][protocol=https]','--no-simulate','-o','clip.media','--',item.url],{cwd:dir,signal});
  const info=await stat(file).catch(()=>null);if(!info||info.size>maxVideo||!info.size)throw Error('visit_media');
  const frames=await sampleVideoFile(file,signal);
  try{
   const shorter=AbortSignal.any([signal,AbortSignal.timeout(18000)]);
   await command(ytdlp(),[...common,'--no-playlist','--skip-download','--write-subs','--sub-langs','zh-Hans,zh-CN,zh,en','--sub-format','vtt/srt/json','-o','captions.%(ext)s','--',item.url],{cwd:dir,signal:shorter});
   for(const name of (await readdir(dir)).filter(n=>/^captions\.(zh-Hans|zh-CN|zh|en)\.(vtt|srt|json)$/.test(n)).sort((a,b)=>Number(a.includes('.en.'))-Number(b.includes('.en.')))){
    const path=join(dir,name);if((await stat(path)).size>1000000)continue;
    const withCues=attachVideoCues(frames,videoCues(await readFile(path,'utf8')));if(withCues.some(f=>f.caption))return withCues;
   }
  }catch{signal.throwIfAborted();}
  return frames;
 }finally{await rm(dir,{force:true,recursive:true});}
}

// The offline recorder produces actual RGB samples. Its entries never link out to a public video.
export function recorderSearch(platform,query){return videoCatalog(platform,null,query).items;}
export function recorderWatch(){
 const frames=describeVisit([0,3,6].map((time,i)=>{
  const rgb=Buffer.alloc(32*18*3);
  for(let y=0;y<18;y++)for(let x=0;x<32;x++){const patch=i<2&&x>=2+12*i&&x<8+12*i&&y>=5&&y<11;rgb.set(patch?[240,210,10]:i===2?[215,24,16]:[14,45,188],(y*32+x)*3);}
  return {time,rgb:rgb.toString('base64')};
 }));
 return attachVideoCues(frames,videoCues('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n先观察光线从哪里来。'));
}
