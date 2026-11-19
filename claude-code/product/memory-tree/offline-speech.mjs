import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('./offline-speech.ps1',import.meta.url));

// Read only bounded, uncompressed PCM audio. Discard WAV metadata before recognition.
export function pcmWave(encoded){
 if(typeof encoded!=='string'||!encoded.length||encoded.length>920000||!/^([a-zA-Z0-9+/]+={0,2})$/.test(encoded))throw Error('speech_format');
 const bytes=Buffer.from(encoded,'base64');
 if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE'||bytes.readUInt32LE(4)!==bytes.length-8)throw Error('speech_format');
 let rate,pcm;
 for(let p=12;p+8<=bytes.length;){
  const type=bytes.toString('ascii',p,p+4),n=bytes.readUInt32LE(p+4),start=p+8;
  if(n>bytes.length-start)throw Error('speech_format');
  if(type==='fmt '){
   if(rate||n<16||bytes.readUInt16LE(start)!==1||bytes.readUInt16LE(start+2)!==1||bytes.readUInt16LE(start+14)!==16)throw Error('speech_format');
   rate=bytes.readUInt32LE(start+4);
   if(rate<8000||rate>48000||bytes.readUInt32LE(start+8)!==2*rate||bytes.readUInt16LE(start+12)!==2)throw Error('speech_format');
  }
  if(type==='data'){if(pcm)throw Error('speech_format');pcm=bytes.subarray(start,start+n);}
  p=start+n+(n%2);
 }
 if(!rate||!pcm?.length||pcm.length%2||pcm.length>rate*2*20)throw Error('speech_format');
 const wav=Buffer.alloc(44+pcm.length);
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(pcm.length,40);pcm.copy(wav,44);
 return wav;
}
function windowsSpeech(wav){
 if(process.platform!=='win32')return Promise.resolve({status:'unavailable'});
 return new Promise((resolve,reject)=>{
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',script],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  let output='';
  const timer=setTimeout(()=>child.kill(),30000);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',part=>{output+=part;if(output.length>24000)child.kill();});
  child.stdin.on('error',()=>{});
  child.on('error',()=>{clearTimeout(timer);reject(Error('speech_unavailable'));});
  child.on('close',code=>{clearTimeout(timer);try{if(code!==0)throw Error();resolve(JSON.parse(output.replace(/^\uFEFF/,'')));}catch{reject(Error('speech_unavailable'));}});
  child.stdin.end(wav.toString('base64'));
 });
}
export async function speechPreview(encoded,recognize=windowsSpeech){
 const wav=pcmWave(encoded);
 let peak=0;for(let i=44;i<wav.length;i+=2)peak=Math.max(peak,Math.abs(wav.readInt16LE(i)));
 if(peak<16)return {status:'unrecognized',text:''};
 const result=await recognize(wav);
 if(result?.status==='unavailable')throw Error('speech_unavailable');
 const text=typeof result?.text==='string'?result.text.trim():'';
 if(text.length>4000)throw Error('speech_format');
 return {status:text?'preview':'unrecognized',text,language:result?.language??null};
}
