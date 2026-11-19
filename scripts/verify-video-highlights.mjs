// Run after npm run build, with ffmpeg on PATH or FISH_RINGS_FFMPEG set.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sampleVideoFile,recorderWatch} from '../claude-code/product/memory-tree/video-visit.mjs';
import {recorderSubtitles} from '../claude-code/product/memory-tree/recorder-film.mjs';
import {videoCues} from '../dist/plugin/claude-code/product/memory-tree/video-cues.js';

const film=fileURLToPath(new URL('../claude-code/product/memory-tree/studio-light-v1.webm',import.meta.url));
const dir=await mkdtemp(join(tmpdir(),'fish-rings-highlight-check-'));
function encode(output,args){
 const run=spawnSync(process.env.FISH_RINGS_FFMPEG||'ffmpeg',['-nostdin','-loglevel','error',...args,output],{encoding:'utf8',windowsHide:true,timeout:60000});
 if(run.error)throw run.error;
 assert.equal(run.status,0,run.stderr);
}
try{
 const highlights=await sampleVideoFile(film,undefined,videoCues(recorderSubtitles),'海边摄影');
 assert.deepEqual(highlights.map(({subject,...pixelEvidence})=>pixelEvidence),recorderWatch());
 assert.deepEqual(highlights.map(f=>f.time),[2,27,58,69]);

 // A film may have sound before its first picture. Time links use the player's
 // timeline; subtitles during the audio-only introduction have no picture.
 const offset=join(dir,'offset.mkv');
 encode(offset,['-f','lavfi','-i','anullsrc=sample_rate=8000:channel_layout=mono','-itsoffset','5','-i',film,
  '-t','77','-map','1:v','-map','0:a','-c:v','copy','-c:a','pcm_s16le']);
 const offsetViews=await sampleVideoFile(offset,undefined,[{time:1,end:2,text:'片头无画面'},{time:63,end:65,text:'摄影背景换色'}],'摄影');
 assert.ok(offsetViews.every(f=>f.time>=5&&f.caption?.text!=='片头无画面'));
 assert.ok(offsetViews.some(f=>f.time===63&&f.caption.time===63&&f.text.includes('红色')));

 const long=join(dir,'ending.mkv');
 encode(long,['-f','lavfi','-i','color=c=blue:s=32x18:r=2:d=888','-f','lavfi','-i','color=c=red:s=32x18:r=2:d=12',
  '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-c:v','ffv1']);
 const nearLimit=await sampleVideoFile(long,undefined,[{time:888,end:890,text:'最后比较摄影用光。'}],'摄影');
 assert.ok(nearLimit.some(f=>f.time===888&&f.caption?.time===888&&f.text.includes('红色')));
 assert.ok(nearLimit.length<=5);
 console.log(JSON.stringify({recorderAndDecodedFilmAgree:true,selected:highlights.map(f=>({time:f.time,caption:f.caption?.text,visual:f.text})),
  delayedVideoChange:63,fifteenMinuteFilmChange:888,modelCalls:0,realQQ:false},null,2));
}finally{await rm(dir,{recursive:true,force:true});}
