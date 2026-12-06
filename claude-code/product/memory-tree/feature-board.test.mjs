import test from 'node:test';
import assert from 'node:assert/strict';
import {billingView,daySplit,experienceLine,featureTodo,personNote,recallStep,senseNote,timeConflict} from './feature-board.mjs';

const dock={status:'ready',path:'plans/dock.md',title:'码头',body:'「周六去码头」',originals:[{text:'约好周六去码头'}]};
const park={status:'ready',path:'plans/park.md',title:'公园',body:'周六去公园'};

test('没有共同原话就不合并，相似经历分开',()=>{
 const miss=recallStep({entries:[dock],query:'那件下雨的事'});
 assert.equal(miss.可核对,false);
 const many=recallStep({entries:[dock,park],query:'周六的安排'});
 assert.equal(many.可核对,false);
 assert.equal(many.相似但不是同一件.length,2);
 const next=recallStep({entries:[dock,{status:'ready',path:'plans/next.md',title:'后续',body:'她说「周六去码头」改到周日'}],query:'码头'});
 assert.equal(next.下一步.依据,'周六去码头');
 assert.equal(experienceLine({versions:[{path:'plans/dock.md',text:'周六'},{path:'plans/park.md',text:'公园'}]}).同一条,false);
 assert.equal(experienceLine({path:'plans/dock.md',versions:[{path:'plans/dock.md',text:'后来改成周日'}],quote:'没说过'}).说明.includes('不在'),true);
});

test('人、词义和日期各自分开，没有账单不报钱',()=>{
 const first=personNote([],{person:'小汐',topic:'照片',step:'paused',quote:'先别提那张照片'});
 const second=personNote(first.事项.map(item=>({person:item.人,topic:item.话题,step:item.状态,quote:item.原话})),{person:'小林',topic:'照片',step:'paused',quote:'小林那张也先放着'});
 const resumed=personNote(second.事项.map(item=>({person:item.人,topic:item.话题,step:item.状态,quote:item.原话})),{person:'小汐',topic:'照片',step:'invited',quote:'小汐那张可以聊了'});
 assert.equal(resumed.事项.find(item=>item.人==='小林').状态,'paused');
 const sense=senseNote([],{term:'年轮',meaning:'记忆插件',quote:'年轮在这里是指记忆插件',speaker:'主人'});
 assert.equal(sense.ok,true);
 assert.equal(senseNote([],{term:'年轮',meaning:'树',quote:'年轮是什么意思'}).ok,false);
 assert.equal(billingView([{provider:'deepseek',model:'flash',currency:'',actual:null}]).金额未知,true);
 assert.equal(timeConflict([{day:'今天',text:'周六去'},{day:'今天',text:'周日去'}]).对不上.length,1);
 assert.equal(timeConflict([{day:'今天',text:'后来改成周日'}]).对不上.length,0);
 assert.equal(daySplit([{when:'今天',role:'user',text:'那相机还要带吗'}]).今天[0].是完成,false);
 assert.ok(featureTodo().不能假装.some(line=>line.includes('淘宝')));
});
