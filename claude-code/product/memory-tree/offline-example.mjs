import {mkdtempSync,mkdirSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createInitializer} from './initialization.mjs';
import {createOfflineRecorder} from './dsh-offline.mjs';
export async function createOfflineExample({dataHome=RUNS}={}){
 mkdirSync(dataHome,{recursive:true});const root=mkdtempSync(join(dataHome,'offline-example-')),tree=await MemoryTree.create(root,{dataHome}),db=new Database(join(root,'workbench.sqlite'));
 try{const init=createInitializer(tree,db);const p=await init.prepare({identity:{name:'离线演示伙伴',role:'用于检验 DSH 输入的虚构伙伴',relationship:'和测试使用者一起核对看海计划',principles:'保留出处；不知道就说不知道',voice:'自然、简短'},files:[{name:'合成看海资料.txt',kind:'reference',bytesBase64:Buffer.from('我们约好周日去看海，带上相机。\n\n看海回来后一起整理照片。').toString('base64')}],baseSnapshotId:null});
 const v=await init.preview({planId:p.id,selections:p.documents[0].chunks.map((c,i)=>({chunkId:c.id,title:i?'照片整理':'看海计划',text:c.text,topic:i?'兴趣/摄影':'生活/出行'}))});await init.publish({planId:p.id,previewHash:v.preview.hash,confirmed:true});
 const recorder=createOfflineRecorder(tree,db);recorder.create('隔离示例会话');return {root,tree,db,recorder,close:async()=>{db.close();await tree.close();}};
 }catch(e){db.close();await tree.close();throw e;}
}
export async function openOfflineExample(root,{dataHome=RUNS}={}){
 if(typeof root!=='string'||dirname(resolve(root))!==resolve(dataHome)||!/^offline-example-[a-zA-Z0-9]+$/.test(basename(root)))throw Error('offline_invalid');
 const tree=await MemoryTree.open(root,{dataHome});let db;
 try{db=new Database(join(root,'workbench.sqlite'),{fileMustExist:true});return {root,tree,db,recorder:createOfflineRecorder(tree,db),close:async()=>{db.close();await tree.close();}};}catch(e){db?.close();await tree.close();throw e;}
}
