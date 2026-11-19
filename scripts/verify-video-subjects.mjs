// Offline acceptance with actual decoded frames and the optional local CPU detector.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {visualTimeline,visitHighlights,streetSubtitles,streetRecorderWatch} from '../claude-code/product/memory-tree/video-visit.mjs';
import {videoCues} from '../dist/plugin/claude-code/product/memory-tree/video-cues.js';
import {subjectAt} from '../dist/plugin/claude-code/product/memory-tree/video-subjects.js';

const film=fileURLToPath(new URL('../claude-code/product/memory-tree/street-subjects-v1.webm',import.meta.url));
const dir=await mkdtemp(join(tmpdir(),'fish-rings-video-'));
const interest='海边摄影',cues=videoCues(streetSubtitles);
const classify=(data,t)=>subjectAt(new Map(data.sights.map(s=>[s.time,{...s,backdrop:Buffer.from(s.backdrop,'base64')}])),t);
try {
 const normal=await visualTimeline(film,undefined,cues,interest,{requireDetector:true});
 const seen=visitHighlights(normal,cues,interest),recorded=streetRecorderWatch(null,null,interest);
 const signature=f=>[f.time,f.subject.status,f.subject.kind,f.subject.action,f.subject.anchors?.map(a=>[a.time,a.rgb])];
 assert.deepEqual(seen.map(signature),recorded.map(signature));
 assert.equal(classify(normal,5).action,'向右移动');assert.equal(classify(normal,10).action,'向左移动');
 assert.equal(classify(normal,15).status,'uncertain');assert.equal(classify(normal,19.5).status,'uncertain');
 const substitute=cues.map(c=>({...c,text:'一只猫正坐在屋顶看风景，摄影。'}));
 const replaced=visitHighlights(normal,substitute,interest);
 assert.deepEqual(replaced.filter(f=>f.subject.status==='observed').map(signature),seen.filter(f=>f.subject.status==='observed').map(signature));
 assert.ok(replaced.filter(f=>f.caption).every(f=>f.caption.text.includes('屋顶')&&!f.subject.text.includes('屋顶')));
 // Reverse the images without reversing the subtitle script. No annotations or
 // expected object locations enter the worker. FFV1 preserves the input pixels.
 const reversed=join(dir,'reverse.mkv');
 execFileSync(process.env.FISH_RINGS_FFMPEG||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-i',film,'-an','-vf','reverse','-c:v','ffv1',reversed],{windowsHide:true});
 const back=await visualTimeline(reversed,undefined,cues,interest,{requireDetector:true});
 const reverseBus=classify(back,10),reversePerson=classify(back,19.5-(5-1));
 assert.equal(reverseBus.kind,'公交车');assert.equal(reverseBus.action,'向右移动');
 assert.equal(reversePerson.kind,'人');assert.equal(reversePerson.action,'向左移动');
 const previous=process.env.FISH_RINGS_VISION_MODEL;let fallback;
 try{
  process.env.FISH_RINGS_VISION_MODEL=join(dir,'unconfigured.onnx');
  const missing=await visualTimeline(film,undefined,cues,interest);fallback=missing.state;
  assert.ok(visitHighlights(missing,cues,interest).every(f=>f.subject.status==='unavailable'));
 }finally{if(previous===undefined)delete process.env.FISH_RINGS_VISION_MODEL;else process.env.FISH_RINGS_VISION_MODEL=previous;}
 console.log(JSON.stringify({picked:seen.map(f=>[f.time,f.subject.text]),identicalSubtitle:seen[0].caption.text===seen[1].caption.text,
  changedCaptionsPreserveObservations:true,reverse:[reverseBus.text,reversePerson.text],football:classify(normal,15).status,
  occlusion:classify(normal,19.5).status,unconfigured:fallback,localCpu:true,apiCalls:0,realQQ:false},null,2));
}finally{await rm(dir,{recursive:true,force:true});}
