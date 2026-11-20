import {randomUUID} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {actionWindow,installedModel,readAction} from './local-perception.mjs';

const width=192,height=128,bytes=width*height*3;
function pngChunk(type,content){
 const data=Buffer.alloc(12+content.length);
 data.writeUInt32BE(content.length);data.write(type,4,4,'ascii');content.copy(data,8);
 data.writeUInt32BE(crc32(data.subarray(4,-4)),data.length-4);return data;
}
function strip(frames){
 const stride=width*3,scanlines=Buffer.alloc((stride*3+1)*height);
 for(let y=0;y<height;y++)for(let i=0;i<3;i++)
  frames[i].copy(scanlines,y*(stride*3+1)+1+i*stride,y*stride,(y+1)*stride);
 const header=Buffer.alloc(13);header.writeUInt32BE(width*3);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('IDAT',deflateSync(scanlines)),pngChunk('IEND',Buffer.alloc(0))]).toString('base64');
}
function previewSamples(frames){
 if(!Array.isArray(frames)||frames.length!==3)throw Error('clip_frames_invalid');
 return frames.map(({time,rgb},i)=>{
  if(!Number.isFinite(time)||time<0||time>14400||(i&&!(time>frames[i-1].time&&time-frames[i-1].time<=1))||
   typeof rgb!=='string'||rgb.length!==bytes*4/3||!/^[A-Za-z0-9+/]+$/.test(rgb))throw Error('clip_frames_invalid');
  const full=Buffer.from(rgb,'base64'),small=Buffer.alloc(32*18*3);
  for(let y=0;y<18;y++)for(let x=0;x<32;x++){
   const start=(Math.floor((y+.5)*height/18)*width+Math.floor((x+.5)*width/32))*3;
   full.copy(small,(y*32+x)*3,start,start+3);
  }
  return {full,time,rgb:small.toString('base64')};
 });
}
export function clipActionQueue(identify=readAction,ready=installedModel){
 let last,controller,running;
 return {
  start(frames){
   if(running)throw Error('clip_action_busy');
   const samples=previewSamples(frames),times=samples.map(x=>x.time);
   const result={id:randomUUID(),times,status:'waiting'};last=result;
   const model=process.env.FISH_RINGS_ACTION_MODEL;
   if(!actionWindow(samples,times)){result.status='insufficient';return {...result};}
   if(!model){result.status='unavailable';return {...result};}
   controller=new AbortController();
   running=(async()=>{
    try{await ready(model,'vision',controller.signal);
     const action=await identify(model,[strip(samples.map(s=>s.full))],times,controller.signal,samples);
     if(action){result.status='observed';result.text=action.text;}else result.status='insufficient';
    }catch{result.status='unavailable';}finally{running=null;}
   })();
   return {...result};
  },
  get(id){if(!last||last.id!==id)throw Error('clip_action_expired');return {...last};},
  async close(){controller?.abort();await running;last=null;}
 };
}
