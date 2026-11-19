// Synthetic growing-library experiment; run with the repository's pinned Node.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import Database from 'better-sqlite3';
import {recallDelta,indexedCandidates} from '../claude-code/product/memory-tree/recall-index.mjs';

const root=mkdtempSync(join(tmpdir(),'fish-rings-growth-'));
const current=new Database(join(root,'current.sqlite')),fresh=new Database(join(root,'independent.sqlite'));
const digest=value=>createHash('sha256').update(value).digest('hex');
function make(i,revision=0){
 const path='notes/m'+i+'.md',title='观测 '+i,topic='合成/天文',text='第 '+i+' 本观测笔记，修订 '+revision+'。';
 return {path,title,topic,text,sha256:digest([title,topic,text].join('\n'))};
}
function fingerprint(db,sql){
 const sum=createHash('sha256');
 for(const row of db.prepare(sql).iterate())sum.update(JSON.stringify(row)+'\n');
 return sum.digest('hex');
}
function quantile(xs,fraction){return Math.round(xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*fraction)-1]);}
try{
 const start=performance.now();
 let nodes=Array.from({length:100000},(_,i)=>make(i)),next=nodes.length,id='v0';
 indexedCandidates(current,id,{nodes},'观测');
 const buildMs=Math.round(performance.now()-start),times=[];
 for(let round=1;round<=60;round++){
  const before=nodes;nodes=before.slice(1);
  const changed=nodes.length-12;
  nodes[changed]=make(Number(nodes[changed].path.match(/m(\d+)/)[1]),round);
  for(let i=0;i<32;i++)nodes.push(make(next++));
  const delta=recallDelta(id,before,nodes);assert.equal(delta.updated.length,33);assert.equal(delta.removed.length,1);
  id='v'+round;
  const now=performance.now();indexedCandidates(current,id,{nodes,recallDelta:delta},'修订');
  times.push(performance.now()-now);
 }
 indexedCandidates(fresh,id,{nodes},'观测');
 assert.equal(current.prepare('SELECT count(*) AS count FROM recall_documents').get().count,nodes.length);
 for(const sql of ['SELECT path,body,signature FROM recall_documents ORDER BY path','SELECT term,path FROM recall_terms ORDER BY term,path']){
  assert.equal(fingerprint(current,sql),fingerprint(fresh,sql));
 }
 console.log(JSON.stringify({initial:100000,final:nodes.length,publications:60,changedPerPublication:{added:32,removed:1,edited:1},indexBuildMs:buildMs,
  updateAndQueryMs:{median:quantile(times,.5),p95:quantile(times,.95)},matchesFullRebuild:true,scope:'合成词索引，包含搜索，不含 Git 发布、备份或界面渲染'},null,2));
}finally{
 current.close();fresh.close();
 if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('fish-rings-growth-'))throw Error('unexpected benchmark directory');
 rmSync(root,{recursive:true,force:true});
}
