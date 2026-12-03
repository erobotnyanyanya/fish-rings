import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// QQ Bridge keeps up to 200 characters of a message in its private receipt log.
function questionFor(body){
  const sentences=body.split(/(?<=[。！？?!])|\n+/u).map(s=>s.trim()).filter(Boolean);
  const explicit=sentences.find(s=>/[？?]$/u.test(s)&&s.length<=60);
  if(explicit)return explicit;
  const sentence=sentences.find(s=>/没|想|挂念|希望|挂在|疑问|为什么/u.test(s))??sentences[0];
  if(!sentence)return null;
  const excerpt=Array.from(sentence.replace(/[。！？?!]$/u,'')).slice(0,36).join('');
  return '「'+excerpt+(excerpt.length<sentence.replace(/[。！？?!]$/u,'').length?'…':'')+'」后来怎样了？';
}

export function diaryCardQuestion(page){
  return page?.wish==='愿意分享'&&typeof page.body==='string'?questionFor(page.body):null;
}

export function privateDiaryMenu(db,journal,agency){
  db.exec('CREATE TABLE IF NOT EXISTS qq_private_diary_menus(scope TEXT PRIMARY KEY,channel TEXT NOT NULL,menu TEXT NOT NULL,options TEXT NOT NULL,issued INTEGER NOT NULL)');
  const saved=db.prepare('SELECT * FROM qq_private_diary_menus WHERE scope=?');
  async function list(channel,scope,guard){
    const options=await journal.cardOptions(channel);
    await guard();
    if(!options.length)return {日记清单:null,说明:'这段私聊暂时没有能核对出处的可分享日记。'};
    const menu='日记活动清单 · '+hash([scope,channel,options]).slice(0,8)+'\n'+options.map((p,i)=>(i+1)+'．'+p.question).join('\n')+'\n回复“把第几条做成活动卡”。';
    const previous=saved.get(scope);
    if(previous?.menu!==menu||previous.channel!==channel)db.prepare('INSERT OR REPLACE INTO qq_private_diary_menus VALUES(?,?,?,?,?)').run(scope,channel,menu,JSON.stringify(options),Date.now());
    return {日记清单:menu,条数:options.length,说明:'将日记清单原样作为一条 QQ 消息发给主人。'};
  }
  async function adopt(channel,origin,guard){
    const {scope,readDiaryReceipts}=origin;
    const offer=saved.get(scope);
    if(!offer||offer.channel!==channel||typeof readDiaryReceipts!=='function')throw Error('请先在这段主人私聊列出日记活动清单。');
    const {rows,owner}=await readDiaryReceipts();
    const ownerRow=r=>r?.isOwner===true&&r.isSelf!==true&&String(r.userId)===owner&&/^-?\d{1,20}$/.test(String(r.messageId));
    const last=rows.findLastIndex(ownerRow),command=rows[last];
    const pick=command?.plain?.trim().match(/^(?:请|麻烦)?(?:帮我)?(?:把|将)第([一二12])条(?:日记)?(?:做成|建成|建)(?:一张)?活动卡(?:吧)?[。！!]?$/u);
    if(!pick)throw Error('还没有收到主人指定序号的 QQ 私聊来信。');
    const number='一1'.includes(pick[1])?1:2;
    const selected=JSON.parse(offer.options)[number-1];
    const invitation=rows[last-1];
    const prior=await agency.journalCardReceipt({channel,scope,selectionId:String(command.messageId)});
    if(prior)return prior;
    if(!selected||invitation?.isSelf!==true||invitation.plain?.trim()!==offer.menu||invitation.time<offer.issued-1000||
       !Number.isFinite(invitation.time)||!Number.isFinite(command.time)||command.time<invitation.time)throw Error('没有对上刚发的清单，请重新列出日记再选。');
    await guard();
    return agency.adoptJournalPage({channel,option:selected,scope,number,selectionId:String(command.messageId),invitationId:hash([scope,invitation.time,offer.menu]),
      verify:()=>saved.get(scope)?.menu===offer.menu,verifyOwner:origin.current});
  }
  return {list,adopt};
}
