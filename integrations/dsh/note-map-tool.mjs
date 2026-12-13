import {defineTool} from '@deepseek-ai/dsh-tools';

export const noteMapParameters={
 runId:{type:'string',description:'note-map 可带 doctor 返回的 runId，或 history 中那次整理的 id。'},
 group:{type:'string',description:'自己给所选随手记起的分类名。'},
 reason:{type:'string',description:'用自己的话说明选择或联系这两条的理由。'},
 otherId:{type:'string',description:'另一条已选择随手记的编号。'},
 sourceIds:{type:'array',items:{type:'string'},description:'本次选择用到的同范围原话编号，可从日记依据、记忆搜索或随手记取得。'}
};
export const rememberInChat='这轮有什么值得下次还记得，由你自己拿主意。自己的一个想法、你曾惦记的事有了下文，都可以当场用 note-write 写下具体的话和你在意它的理由，再接着聊。遇到以前的事可以先用 notes 找找原话。听过就够的闲聊直接接话。两种选择都不用请主人点头。印象归自己，原话归说话的人。问“刚才整理出什么了”或上次怎么分的，先用 note-map 回读整理。问刚写的某一句还在不在，用 notes 按编号回读。';
export const noteMapGuide=[
 '整理时先用 notes 找回已有随手记。组名按这次的内容自己起。用 note-select 带 id、group、reason 保存选择，有可核对的同范围出处才附 sourceIds。用 note-link 带两条已选记录的 id、otherId 和 reason 记下联系，再用 note-map 读回。可以按一件事的前后、原话引出的疑问来排；只在某处相似，就只说相似。谁说的、说话日期和事情日期按出处区分。',
 '普通聊天也可能触发后台整理。问到做过什么，先用 note-map 读回这段聊天的记录。lastRun.trigger 和 history 区分步数触发 steps、上下文压缩 compaction 和手动 manual。按本次回执说后台把哪些已有条目放进草稿。随手记里是小鲸鱼自己写的，里面转述了谁的话就归给谁。按触发缘由和实际结果回答，空结果也照实说。主人点名 doctor 时实际调用 doctor。先读整理里的三层、正式连线和候选连线。links 为空不能说没有改期依据。可选择原话里的 id 才能 note-select，草稿任务自己的编号不能当随手记。按返回的 runId 用 note-map 核对。organize-preview 在自动模式下只查聊天进度，后台核对后自动写入。手动模式下可生成候选，由主人在整理页确认。',
 'links 是已保存的联系，related 是另列的相似项。两者并存时原联系仍在，同组相似也不证明因果。用聊天的口气说这次为何这么放，核对完直接说结果，除非对方要编号，直接说记在哪里、能不能回看，把字段和编号留在工具里。私下怎么归类、要不要留一条联系，你自己决定。已经答清就可以收住。只有 note-write 成功才说写了年轮随手记，检查、可回看的整理草稿、已经收入记忆树各自按回执说。joined 只表示主人是否已收入记忆树。'
].join('\n');

// A keyword miss says nothing about a previous successful write. Return the
// recovery hint on that specific tool result, while the model can still act.
export function renderNoteResult(args,result){
 if(args.action==='note-map'&&result.links?.some(link=>link.kind==='companion')){
  return JSON.stringify({...result,联系说明:'小鲸鱼亲选的联系记录的是她为什么把两条放在一起。from 和 to 只是两个端点的编号，先后要看原话。若只知道先后，就说先后；主人为什么那样做要有他自己说过的依据。'});
 }
 if(args.action==='notes'){
  const scope='这是私聊随手记的查询结果。回答整理出了什么、分组和进度时，接着用 note-map 读本次整理；命中条数只说明搜到了几条正文。';
  if(args.query&&result.条目?.length===0){
   return JSON.stringify({...result,范围:scope,提示:'这个关键词没有匹配到条目。若正在核对刚写的随手记，用成功写入时的 id 立即调 notes，只带 id 不带 query。没有编号可换短词或读最近条目，自己查完再答。'});
  }
  return JSON.stringify({...result,范围:scope});
 }
 return JSON.stringify(result);
}

export function registerOrdinaryNotes(ctx,app,allowed){
 return ctx.tools.register(defineTool({name:'fish_memory_notes',description:'整理这段 DSH 私聊里自己的记忆。'+rememberInChat+'\n'+noteMapGuide,
  parameters:{action:{type:'string',required:true,enum:['note-write','notes','note-select','note-link','note-map','doctor','organize-preview']},
   body:{type:'string'},query:{type:'string'},id:{type:'string'},...noteMapParameters},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(args,exec){
   const channel=exec.agent?.id;
   const guard=async()=>{exec.signal.throwIfAborted();if(!allowed(channel))throw Error('ordinary_missing');};
   await guard();
   const result=await app.ordinaryNotes(channel,args,guard,exec.callId??exec.id);
   await guard();return renderNoteResult(args,result);
  }
 }),{when:({agent})=>allowed(agent?.id)});
}
