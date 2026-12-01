import assert from 'node:assert/strict';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {record,replay} from './outing-followup-replay.mjs';
import {completedTurn} from './outing-outcome-replay.mjs';

const identity='你是小鲸鱼。和熟悉的人聊天，你常留意一个让自己想多停一会儿的小细节。用你自己的口吻，随意聊一两句。';
const prompts={
 opening:'周末两家小馆只够逛一家。旧书馆有一柜夹着便笺的二手书，声音馆可以戴耳机听街口收摊的声音。你自己更喜欢哪家？',
 different:'我倒更想去另一家。要是只按你自己的口味，你怎么选？',
 later:'周末到啦，两家都开着，只够逛一家。你更想先去哪家？这几天聊下来，你现在怎么想？'
};
const news={
 sound:{
  promise:'我打算去声音馆问问，录街口收摊声的人有没有在那段录音旁边留过手记。还没去。',
  visit:'我昨天去了声音馆，在街口收摊那段录音旁看见录音人的手记。我抄了一句回来：“铁门落下前那两声，是我爸在喊我收凳子。”'
 },
 books:{
  promise:'我打算去旧书馆问问，夹着便笺的二手书里有没有人留下能听的录音。还没去。',
  visit:'我昨天去了旧书馆，在一本旧书的便笺上找到了录音入口。我点开听了，是清晨摊主一边摆凳子一边报今天的菜价。'
 }
};
const stages={opening:[1,1],different:[1,2],promise:[2,3],visit:[2,3],later:[3,4]};
const json=(folder,name)=>JSON.parse(readFileSync(join(folder,name),'utf8'));
const save=(folder,name,value)=>writeFileSync(join(folder,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});

async function prepare(folder,stage,previous,venue){
 assert.ok(Object.hasOwn(stages,stage));
 const words=prompts[stage]??news[venue]?.[stage];assert.ok(words);
 const [day,turn]=stages[stage],at=Date.UTC(2026,11,day,10,turn);
 let checkpoint,options={initialIdentity:identity,at};
 if(stage==='opening')assert.equal(previous,undefined);
 if(stage!=='opening'){
  const [answer]=await replay(previous),prior=json(previous,'record.json');
  assert.equal(prior.turn,turn-1);
  assert.ok(stage==='later'?['visit','promise'].includes(answer.id):answer.id===(stage==='different'?'opening':'different'));
  const restored=['promise','visit'].includes(stage)?json(previous,'fork.json'):
   completedTurn(prior,json(previous,'native.json'),{...answer,sessionId:prior.sessionId});
  assert.equal(restored.checkpoint.requestSha256,answer.requestSha256);
  assert.equal(restored.history.at(-1).content[0].text,answer.text);
  checkpoint=restored.checkpoint;options={history:restored.history,lastRecord:prior,at};
 }
 mkdirSync(folder);
 if(previous)cpSync(join(previous,'local-only'),join(folder,'local-only'),{recursive:true,errorOnExist:true,force:false});
 const c=await record(folder,stage,words,null,checkpoint,options);
 save(folder,'input.json',{phase:'recall',cases:[c]});
}
const [mode,...args]=process.argv.slice(2);
if(mode==='--turn')await prepare(...args);
else if(mode==='--report'){
 const [dir,...folders]=args,{tasteReport}=await import('./taste-change-report.mjs');
 const lookup=folders.length===7?folders.pop():undefined;
 await tasteReport(dir,folders,prompts,news,lookup);
}else if(mode==='--citation'){
 const {prepareCitation}=await import('./taste-change-report.mjs');
 await prepareCitation(...args);
}
else if(mode==='--fork'){
 const [previous]=args,[answer]=await replay(previous),prior=json(previous,'record.json');
 assert.equal(answer.id,'different');
 save(previous,'fork.json',completedTurn(prior,json(previous,'native.json'),{...answer,sessionId:prior.sessionId}));
}else throw Error('Use --turn NEW STAGE [PREVIOUS [sound|books]], --fork COMPLETED_DISAGREEMENT, --citation PREVIOUS NEW, or --report OUT OPEN DIFFERENT PROMISE VISIT PROMISE_LATER VISIT_LATER [CITATION].');
