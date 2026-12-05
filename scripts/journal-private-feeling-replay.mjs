import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Exercise the ordinary private journal on a turn with no owner quotation.
export async function replayPrivateFeeling({packageRoot,output,call,provenance}){
  mkdirSync(output);
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const {privateJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/private-journal.mjs')));
  const file=join(output,'journal.sqlite'),db=new Database(file);
  const id='blue-pencil',channel='synthetic-owner';
  const words='我现在心里挺高兴的。我想把这点开心悄悄写给自己留着。';
  const turn={channel,source:id,dialogue:[{role:'assistant',text:words}]};
  const book=privateJournal(db,{binding:()=>({hash:'private-feeling',audience:{kind:'private',key:'local-owner'}}),
    routeReady:()=>true,mood:()=>null,available:source=>source===id,turn:()=>turn,readDialogue:provenance==='real-model',
    model:async(wire,_turnId,purpose)=>{
      if(purpose!=='dialogue'&&provenance==='recorder')return JSON.stringify({phase:'平常',feelingNow:'有些愉快',continuity:{helps:null,weighingOnMe:null},
        page:{wish:'想自己留着',body:'我想留下这份开心。',feeling:'开心'},notice:null});
      const {text}=await call(purpose==='dialogue'?'dialogue':'high',wire);
      if(purpose!=='dialogue')writeFileSync(join(output,'appraisal.txt'),text);
      return text;
    }});
  try{
    await book.configure(channel,true);
    await book.enqueue(channel,id);await book.assess(channel);
    const row=db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id);
    assert.ok(row);const d=JSON.parse(row.data);
    const view=await book.expression(channel,'next-turn'),list=await book.list(channel);
    const page=d.page?await book.page(channel,id,true):null;
    writeFileSync(join(output,'results.json'),JSON.stringify({provenance,inputOrigin:'fixture',turn,privatePage:page?.body??null,
      quote:page?.quote??null,wish:d.page?.wish??null,observations:d.observations,grounds:d.feelingEvidence,
      feeling:d.feelingNow,mood:d.longMood,entries:list.items.length,publicView:view},null,2));
    assert.ok(page?.body&&['想自己留着','绝密'].includes(d.page.wish),'已写下只给自己的手记');
    if(provenance==='real-model'){
      assert.equal(d.feelingEvidence?.up?.source?.quote,'我现在心里挺高兴的。');
      assert.equal(d.feelingEvidence.steady,null);
      assert.equal(view.contact,null);
    }
    assert.equal(page.quote,null);assert.equal(view.words,null);
    assert.ok(!JSON.stringify(view).includes(page.body));
  }finally{db.close();}
}
