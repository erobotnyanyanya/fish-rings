import {defineTool} from '@deepseek-ai/dsh-tools';

export const noteMapParameters={
 group:{type:'string',description:'自己给所选随手记起的分类名。'},
 reason:{type:'string',description:'用自己的话说明选择或联系这两条的理由。'},
 otherId:{type:'string',description:'另一条已选择随手记的编号。'},
 sourceIds:{type:'array',items:{type:'string'},description:'本次选择用到的同范围原话编号，可从日记依据、记忆搜索或随手记取得。'}
};
export const noteMapGuide=' 想留下轻量记忆中的一句话，用 note-write 存正文，或用 notes 找到已有编号。用 note-select 带 id、group、reason 和已有的 sourceIds 记录自己的分类。用 note-link 带 id、otherId 和 reason 连接两条已选择的记忆。note-map 读回真正保存的内容。主人明确说重新整理时，调用 doctor 准备整理草稿。';

export function registerOrdinaryNotes(ctx,app,allowed){
 return ctx.tools.register(defineTool({name:'fish_memory_notes',description:'整理这段 DSH 私聊里自己的记忆。'+noteMapGuide,
  parameters:{action:{type:'string',required:true,enum:['note-write','notes','note-select','note-link','note-map','doctor']},
   body:{type:'string'},query:{type:'string'},id:{type:'string'},...noteMapParameters},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(args,exec){
   const channel=exec.agent?.id;
   const guard=async()=>{exec.signal.throwIfAborted();if(!allowed(channel))throw Error('ordinary_missing');};
   await guard();
   const result=await app.ordinaryNotes(channel,args,guard,exec.callId??exec.id);
   await guard();return JSON.stringify(result);
  }
 }),{when:({agent})=>allowed(agent?.id)});
}
