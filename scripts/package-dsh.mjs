import {mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync,copyFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,dirname,resolve,relative,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {ROOT} from './check-environment.mjs';
import {supportedDshVersions} from '../integrations/dsh/compatibility.mjs';
const output=join(ROOT,'runs','dsh-package-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,6));
mkdirSync(output,{recursive:true});
execFileSync(process.execPath,[join(ROOT,'node_modules/typescript/bin/tsc'),'-p',join(ROOT,'tsconfig.plugin.json')],{stdio:'inherit'});
const files=new Set(['dist/plugin/integrations/dsh/group-plan-recorder.js','dist/plugin/claude-code/product/memory-tree/shared-work.js','dist/plugin/claude-code/product/memory-tree/source-media.js','scripts/setup-video-vision.ps1','claude-code/product/memory-tree/street-subjects-v1.webm','claude-code/product/memory-tree/street-observations.json.gz','claude-code/product/memory-tree/visual-detector.py','dist/plugin/claude-code/product/memory-tree/video-subjects.js','claude-code/product/memory-tree/studio-light-v1.webm','dist/plugin/claude-code/product/memory-tree/video-highlights.js','dist/plugin/claude-code/product/memory-tree/video-cues.js','dist/plugin/integrations/dsh/onebot-identity.js','dist/plugin/claude-code/product/memory-tree/frame-observation.js','dist/plugin/claude-code/product/memory-tree/youtube-list.js','dist/plugin/claude-code/product/memory-tree/video-catalog.js','claude-code/product/memory-tree/offline-speech.ps1','baseline/core-build.json','dist/plugin/claude-code/product/memory-tree/memory-lenses.js','dist/plugin/claude-code/product/memory-tree/captions.js','dist/plugin/claude-code/product/memory-tree/page-metadata.js','dist/plugin/claude-code/product/memory-tree/feed-catalog.js','dist/plugin/claude-code/product/memory-tree/erasure-rows.js','common-input/fixtures/fixture-data.json','dist/plugin/claude-code/product/companion-state/conversation-timing.js','dist/plugin/claude-code/product/companion-state/topic-feedback.js','dist/plugin/claude-code/product/companion-state/journal-appraisal.js','dist/plugin/claude-code/product/companion-state/diary.js','dist/plugin/claude-code/product/companion-state/activity-choice.js','dist/plugin/claude-code/product/companion-state/activity-review.js','dist/plugin/claude-code/product/companion-state/activity-schedule.js','dist/plugin/claude-code/product/memory-tree/word-choice.js','dist/plugin/claude-code/product/memory-tree/web-observation.js','dist/plugin/claude-code/product/memory-tree/exploration-share.js','dist/plugin/claude-code/product/memory-tree/plan-language.js','dist/plugin/claude-code/product/memory-tree/recall-reading.js','dist/plugin/integrations/dsh/owner-plan-history.js']);
files.add('dist/plugin/claude-code/product/companion-state/relationship-step.js');
files.add('dist/plugin/integrations/dsh/group-archive.js');
for(const f of JSON.parse(readFileSync(join(ROOT,'baseline/core-build.json'),'utf8')).builtFiles)files.add('claude-code/'+f.path);
files.add('claude-code/product/memory-tree/galactic-dust.webp');
files.add('claude-code/product/memory-tree/galactic-grain.webp');
files.add('claude-code/product/memory-tree/galactic-glass.webp');
for(const dir of ['claude-code/product/memory-tree','claude-code/product/companion-state','integrations/dsh','integrations/dsh-cognition-plugin','integrations/dsh-plugin']){
 for(const f of readdirSync(join(ROOT,dir),{withFileTypes:true})){
  if(f.isFile()&&/\.(mjs|cjs|js|html|css|yml)$/.test(f.name)&&!f.name.endsWith('.test.mjs')&&!['demo.mjs','boundary-demo.mjs','test-host.mjs'].includes(f.name))files.add(dir+'/'+f.name);
 }
}
const main=JSON.parse(readFileSync(join(ROOT,'integrations/dsh-plugin/package.json'),'utf8'));
main.main='./integrations/dsh-plugin/index.mjs';
main.exports={'.':main.main,'./client':'./integrations/dsh-plugin/client.cjs'};
main.dsh.bundle.patch='./integrations/dsh-plugin/cordis.patch.yml';
const rootPackage=JSON.parse(readFileSync(join(ROOT,'package.json'),'utf8'));
const testDependencies=JSON.parse(readFileSync(join(ROOT,'integrations/dsh/package.json'),'utf8')).dependencies;
// DSH's runtime resolver shares declared peers with the host. Shipping its
// registries as ordinary dependencies splits module-local scope identities.
const hostRange=supportedDshVersions.join(' || ');
if(main.engines.dsh!==hostRange)throw Error('DSH engine and recorder versions disagree');
const developmentHosts=Object.fromEntries(Object.entries(testDependencies).filter(([name])=>name.startsWith('@deepseek-ai/')));
// The standalone test installation pins its host. The distributed plugin must
// resolve registries and message types from the running DSH version.
main.peerDependencies=Object.fromEntries(Object.entries(developmentHosts)
 .filter(([name])=>name!=='@deepseek-ai/dsh-client-ui-slots')
 .map(([name,version])=>[name,name.startsWith('@deepseek-ai/dsh-')?hostRange:version]));
main.dependencies={...rootPackage.dependencies,...Object.fromEntries(Object.entries(testDependencies).filter(([name])=>!name.startsWith('@deepseek-ai/')))};
main.devDependencies=developmentHosts;
const bridgePeers=JSON.parse(readFileSync(join(ROOT,'integrations/dsh/package.json'),'utf8')).overrides['dsh-onebot-qq'];
main.overrides={...rootPackage.overrides,'dsh-onebot-qq':Object.fromEntries(
 Object.entries(bridgePeers).map(([name,version])=>[name,name.startsWith('@deepseek-ai/dsh-')?hostRange:version]))};
main.engines.node='>=24 <25';
files.add('LICENSE');
files.add('LICENSE.zh-CN.md');
// Generate the shipped example solely from the built-in synthetic text. Never
// package a developer's working library, logs, Git hooks or coordinator locks.
const {createOfflineExample}=await import('../claude-code/product/memory-tree/offline-example.mjs');
const scratch=mkdtempSync(join(ROOT,'runs','example-package-'));
try{
 const example=await createOfflineExample({dataHome:scratch,usePackagedSeed:false});
 await example.close();
 const seed='claude-code/product/memory-tree/example-seed/';
 const entries=['prototype.json','archive.sqlite','publication.sqlite','workbench.sqlite','memory.git/HEAD','memory.git/config'];
 for(const dir of ['candidates','reviews','memory.git/objects','memory.git/refs']){
  for(const path of readdirSync(join(example.root,dir),{recursive:true,withFileTypes:true})){
   if(path.isFile())entries.push(relative(example.root,join(path.parentPath,path.name)).replaceAll('\\','/'));
  }
 }
 for(const entry of entries){
  const dest=join(output,seed,entry);
  mkdirSync(dirname(dest),{recursive:true});
  copyFileSync(join(example.root,entry),dest);
 }
 main.files=[...files,...entries.map(entry=>seed+entry),'PACKAGE-MANIFEST.json','README.md'];
}finally{
 rmSync(scratch,{recursive:true,force:true});
}
writeFileSync(join(output,'package.json'),JSON.stringify(main,null,2)+'\n',{flag:'wx'});
copyFileSync(join(ROOT,'integrations/dsh-plugin/README.md'),join(output,'README.md'));
for(const file of files){const target=resolve(output,file);const rel=relative(output,target);if(isAbsolute(rel)||rel.startsWith('..'))throw Error('package_path_escape');mkdirSync(dirname(target),{recursive:true});copyFileSync(join(ROOT,file),target);}
const sha=b=>createHash('sha256').update(b).digest('hex');
const manifest={label:'DSH-FISH-RINGS-P0-86',dsh:main.engines.dsh,isolatedRecorderDsh:supportedDshVersions,sourceOnly:false,formalAcceptance:'not_run',files:[...main.files.filter(path=>path!=='PACKAGE-MANIFEST.json'),'package.json'].sort().map(path=>({path,sha256:sha(readFileSync(join(output,path)))}))};
writeFileSync(join(output,'PACKAGE-MANIFEST.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(output);
