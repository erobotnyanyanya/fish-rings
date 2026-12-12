import test from 'node:test';
import assert from 'node:assert/strict';
import {capabilityMap,clueRecall,listThreads,threadNote} from './bot-gap.mjs';

const plan={status:'ready',path:'plans/dock-visit.md',title:'码头计划',topic:'计划',body:'周六去码头',originals:[{text:'约好周六去码头'}]};

test('没有共同用词时说明缺依据，不把同主题并成一件事',()=>{
 const miss=clueRecall({entries:[plan],rounds:[],query:'那件下雨的事'});
 assert.equal(miss.可核对,false);
 assert.match(miss.缺的依据,/没有这些词/);
 const many=clueRecall({entries:[plan,{...plan,path:'plans/park.md',title:'公园',body:'周六去公园'}],query:'周六的安排后来改成周日'});
 assert.equal(many.可核对,false);
 assert.match(many.缺的依据,/不能确定/);
 const hit=clueRecall({entries:[plan],rounds:[{userText:'后来改成周日',roundKey:'r2',messageId:'m2'}],query:'码头后来改成周日'});
 assert.equal(hit.判断,'旧事有变化');
 assert.equal(hit.计划.正文,'周六去码头');
});

test('搁置一件不会打开或关掉另一件',()=>{
 const first=threadNote([],{topic:'码头',step:'paused',quote:'先别提码头'});
 const second=threadNote(first.事项.map(item=>({topic:item.话题,step:item.状态,quote:item.原话})),{topic:'照片',step:'paused',quote:'照片也先放着'});
 assert.equal(listThreads(second.事项.map(item=>({topic:item.话题,step:item.状态,quote:item.原话}))).件数,2);
 const resumed=threadNote(second.事项.map(item=>({topic:item.话题,step:item.状态,quote:item.原话})),{topic:'码头',step:'invited',quote:'码头可以聊了'});
 assert.equal(resumed.只影响,'码头');
 assert.equal(resumed.事项.find(item=>item.话题==='照片').状态,'paused');
 assert.equal(resumed.事项.find(item=>item.话题==='码头').状态,'invited');
 assert.ok(capabilityMap().先不要假装能做.some(line=>line.includes('真实 QQ')));
});
