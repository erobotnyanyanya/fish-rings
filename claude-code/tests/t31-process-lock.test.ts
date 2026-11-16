import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {Child,dbPath,createStore,openStore,assertStatus} from './harness.js';

test('Windows coordinator lock distinguishes a recycled live PID from the original process; a genuinely live holder still excludes a second writer', {skip:process.platform!=='win32'}, async()=>{
 const path=dbPath('t31-process-identity'),first=Child.start('t31-first');
 assertStatus(await createStore(first,path),'created');
 const lock=JSON.parse(readFileSync(path+'.coordinator.lock','utf8')) as {pid:number;token:string;processStart?:string};
 assert.match(lock.processStart??'',/^[0-9]+$/);
 const blocked=Child.start('t31-live-contender');assertStatus(await openStore(blocked,path),'error');await blocked.endStdin();
 await first.kill();
 // The test driver is demonstrably alive but cannot be the child that created
 // this lock. This deterministically models Windows recycling the old PID.
 writeFileSync(path+'.coordinator.lock',JSON.stringify({...lock,pid:process.pid}));
 const recovered=Child.start('t31-recovered');assertStatus(await openStore(recovered,path),'opened');
 const fresh=JSON.parse(readFileSync(path+'.coordinator.lock','utf8')) as {pid:number;processStart?:string};
 assert.equal(fresh.pid,recovered.proc.pid);assert.match(fresh.processStart??'',/^[0-9]+$/);
 const stillBlocked=Child.start('t31-recovered-contender');const denial=await openStore(stillBlocked,path);assertStatus(denial,'error');assert.equal(denial['code'],'second_writer_rejected');await stillBlocked.endStdin();await recovered.close();
 const afterClose=Child.start('t31-after-close');assertStatus(await openStore(afterClose,path),'opened');await afterClose.close();
});
