import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import Database from 'better-sqlite3';
import {createPrivateTrial} from './qq-private-trial.mjs';

test('one private grant saves one verified reading and one sourced worksheet, without adopting an interest',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const url='https://example.org/nature',other='https://example.org/art',id=randomUUID();
 let reads=0,allowed=true;
 const reader=async url=>{reads++;return {url,title:'Nature',text:'A short public observation.',retrievedAt:'2026-12-03'};};
 const flow=createPrivateTrial(db,reader),signal=new AbortController().signal;
 const run=(action,args={},binding='owner')=>flow.act(binding,{id,action,...args},async()=>{if(!allowed)throw Error('revoked');},signal);
 assert.deepEqual(await run('trial'),{available:false});
 flow.grant('owner',id,[url,other]);
 await assert.rejects(run('trial-read',{url},'group'),/scope/);
 await assert.rejects(run('trial-read',{url:'https://example.org/unknown'}),/trial_url/);
 await Promise.all([run('trial-read',{url}),assert.rejects(run('trial-read',{url}),/busy/)]);
 assert.equal((await run('trial-read',{url})).text,'A short public observation.');
 await assert.rejects(run('trial-read',{url:other}),/used/);
 await assert.rejects(run('trial-card',{question:'What?',quote:'wrong quote',note:'Note'}),/quote/);
 const args={question:'What can we see?',quote:'public observation',note:'This is an observation.'};
 const card=await run('trial-card',args);assert.equal(card.sources[0].url,url);assert.equal(card.observation,args.note);
 assert.deepEqual(await run('trial-card',args),card);assert.equal(reads,1);
 assert.ok(createPrivateTrial(db,reader).grant('owner',id,[url,other]).card);
 allowed=false;await assert.rejects(run('trial'),/revoked/);
});
