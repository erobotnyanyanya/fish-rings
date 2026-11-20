import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

export async function verifySourceMedia(invoke,reopen){
 const add=text=>invoke('/api/original',{text,operationId:randomUUID()});
 const original=await add('合成录音：第二段开始处有一次轻响。');
 const other=await add('合成对照：另一个房间的录音。');
 const bytes=Buffer.alloc(384044);
 bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
 bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
 bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);
 bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);
 bytes.writeUInt32LE(bytes.length-44,40);bytes.writeInt16LE(1200,196628);
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const api=(method,b={},sourceId=original.eventId)=>invoke('/api/library/media-'+method,{sourceId,...b});
 const input={confirm:true,bytes:bytes.length,name:'合成录音.wav',sha256};
 await assert.rejects(api('begin',{...input,confirm:false}));
 const a=await api('begin',input),id=a.id;
 assert.equal(a.blocks,2);assert.equal(a.complete,false);
 const part=n=>({id,n,data:bytes.subarray(n*a.blockBytes,(n+1)*a.blockBytes).toString('base64')});
 await api('write',part(0));await assert.rejects(api('finish',{id}));
 await assert.rejects(api('read',{id,n:0}));await reopen?.();
 assert.deepEqual((await api('begin',input)).received,[0]);
 await api('write',part(0));const wrong=Buffer.from(part(0).data,'base64');wrong[48]=9;
 await assert.rejects(api('write',{id,n:0,data:wrong.toString('base64')}));
 await api('write',part(1));const saved=await api('finish',{id});assert.equal(saved.mime,'audio/wav');
 assert.equal((await api('list')).length,1);await api('finish',{id});
 assert.deepEqual(await api('list',{},other.eventId),[]);
 await assert.rejects(api('read',{id,n:0},other.eventId));
 const chunks=[];
 for(let n=0;n<a.blocks;n++)chunks.push(Buffer.from((await api('read',{id,n})).data,'base64'));
 assert.deepEqual(Buffer.concat(chunks),bytes);
 const bad=await api('begin',{...input,name:'坏摘要.wav',sha256:'a'.repeat(64)});
 for(let n=0;n<a.blocks;n++)await api('write',{...part(n),id:bad.id});
 await assert.rejects(api('finish',{id:bad.id}));await api('discard',{id:bad.id});
 assert.equal((await api('list')).length,1);
 return {source:original.eventId,media:id,sha256,bytes:bytes.length,resumed:!!reopen,duplicateSingle:true,otherSourceHidden:true,corruptRefused:true};
}
