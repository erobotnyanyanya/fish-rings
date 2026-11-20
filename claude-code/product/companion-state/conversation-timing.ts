// Only a fresh utterance by this conversation's user can open the floor.
// No clock, mood score or inference about the user's availability belongs here.
export type Floor = 'neutral' | 'listening' | 'later';
export type Timing = {floor: Floor; action: 'listen' | 'defer' | 'respond' | 'consider'; reason: string};

const postpones = [
  /^(?:我|我们)?(?:现在有点忙|现在忙|先忙|先忙一会儿?|忙完再聊|先去忙|先去睡(?:觉)?了?|要去睡(?:觉)?了)$/u,
  /^(?:我们|咱们|这事|这个话题|你的事|这件事|那件事)?(?:还是)?(?:晚点儿?|回头|下次|改天|明天|等会儿?|等我忙完)(?:再)?(?:说|聊|谈)(?:这个|这事)?$/u,
  /^(?:先不要|先别|暂时别)(?:说|提|分享|打扰我|聊)(?:这个|这些|了)?$/u,
  /^(?:这件事|这个话题)?先放(?:一放|着)$/u,
  /^(?:(?:今天|咱们今天|我们今天)(?:就|先)?聊到这[里儿]?|先聊到这[里儿]?|晚安|先下了|回头见)$/u,
];
const unfinished = /^(?:(?:我|我的话|我这边)?(?:还|都还)?(?:没|没有)(?:说完|讲完|讲清楚)|(?:先)?(?:听我|让我)(?:把话)?(?:说完|讲完|继续说|继续讲)|(?:我)?还有(?:一点|一件事|一段|后半段)(?:没说|要说|想说|要讲)?|(?:先)?别(?:打断我|插话)|(?:你)?先听(?:我说)?|(?:我)?接着说)$/u;
const closedTopic = /^(?:(?:好|好了)?(?:我|我的话|我这边)?(?:都|已经)?(?:说完|讲完)了|(?:这个话题|这件事|这事|这个问题|刚才的事|刚才那件事)(?:已经|就|算)?(?:聊完了|说完了|说清楚了|解决了|告一段落了?|到这里|聊到这(?:里|儿)?)|就这些(?:了)?)$/u;
const invitations = [
  /^(?:现在|这会儿)?(?:可以|能)(?:听你说(?:了)?|聊了|聊聊你的事了)$/u,
  /^(?:现在)?(?:轮到你(?:说)?了?|换你说|你(?:可以)?(?:说说看|说|接着说))$/u,
  /^(?:你|你现在)(?:有什么|有啥|有没有什么|想)(?:想)?(?:跟我|和我)?分享(?:的(?:事|事情|东西|话题)?)?(?:吗)?$/u,
  /^(?:现在)?(?:说说|聊聊|讲讲)你(?:想分享的(?:事)?|的事)$/u,
  /^(?:你(?:呢|那边呢)|你那边(?:有什么新鲜事|有什么新发现)|说说你那边的事|听听你的(?:事|新发现)|你想分享什么)$/u,
];
const reported = /[“”「」『』"'‘’]|(?:如果|要是|假如|等到|比如|例如|举例|原话|转述|意思是|[他她]说|朋友说|机器人说)/u;
// Only a complete, directly addressed instruction can change a named reminder.
export function namedTopicInstruction(input: string) {
  const line = input.trim().replace(/[。！!]$/u,'').trim();
  if (!line || line.length > 130 || /[，,。.!！?？；;：:\n“”「」『』"'‘’]/u.test(line) || reported.test(line)) return null;
  const hold = /^(?:请)?(?:别再|不用再|不要再)(?:主动)?(?:问|提|提醒)(?:我)?(?:关于)?(.+?)了?$/u.exec(line)
    ?? /^(.+?)(?:这件事|这事)?(?:先放一放|先放着|晚点再聊|回头再聊|不用再问了)$/u.exec(line);
  const resume = /^(?:现在)?(?:可以再聊|可以再提|恢复提醒)(.+?)了?$/u.exec(line);
  const cancel = /^(?:请)?取消(?:提醒|待办)(.+)$/u.exec(line);
  const title = (hold ?? resume ?? cancel)?.[1]?.trim();
  if (!title || title.length > 100 || /^(?:我|这|那|这个|那个|这件事|那件事|这个话题|你的事)$/u.test(title)) return null;
  return {title, action:hold ? 'hold' as const : resume ? 'resume' as const : 'cancel' as const};
}

export function lastReminderInstruction(line:string) {
  const s=line.trim().replace(/[。！!]$/u,'');
  if(/^(?:请)?取消(?:刚才|上面)(?:那|这)(?:一)?(?:项|个)提醒$/u.test(s))return 'cancel' as const;
  if(/^(?:刚才那件事|这个提醒|这件事)(?:就)?(?:先别再问了|不用再问了|别再提了)$/u.test(s))return 'hold' as const;
  return null;
}

const deferred: Timing = {floor:'later',action:'defer',reason:'你说晚点再聊，等你明确愿意听再提。'};

export function conversationTiming(input: string | undefined, previous: Floor = 'neutral'): Timing {
  if (!input?.trim()) return {floor:previous,action:'respond',reason:'这轮没有新的本人发言。'};
  const line = input.normalize('NFKC').trim();
  const phrases = line.split(/[，,。.!！?？；;：:\n]+/u).map(s => s.trim().replace(/(?<!你)(?<!那边)[吧呢呀啊]$/u,'')).filter(Boolean);
  const rawLast = phrases.at(-1) ?? '';
  const last = rawLast.replace(/^(?:不过|但是|算了|改主意了)[，,\s]*/u,'');
  const direct = !reported.test(line);
  const question = /[?？]\s*$/u.test(line);
  // A direct final handoff can revise an earlier instruction in the same message.
  // A bare 你呢 can ask for an opinion on the current subject. It needs a clear close.
  const invites = (s:string) => invitations.some(rule => rule.test(s));
  const indirect = /^(?:你呢|你那边呢)$/u.test(last);
  const handingOver = invites(last) && (!indirect || phrases.slice(0,-1).some(s=>closedTopic.test(s)));
  if (direct && handingOver && (!phrases.some(s=>unfinished.test(s)) || /^(?:不过|但是|算了|改主意了)/u.test(rawLast)))
    return {floor:'neutral',action:'consider',reason:'你最后把话交给了我。'};
  if (direct && phrases.some(s => postpones.some(rule => rule.test(s)))) return deferred;
  if (direct && phrases.some(s => unfinished.test(s)) && !question)
    return {floor:previous==='later'?'later':'listening',action:'listen',reason:'你还有话要说，先听你讲完。'};
  // An ordinary change of subject is still the user's turn, even after a close.
  if (direct && previous !== 'later' && phrases.slice(0,-1).some(s=>closedTopic.test(s)) && !closedTopic.test(last))
    return {floor:'neutral',action:'respond',reason:'你收住了上一件事，接着说了新的话题。'};
  if (previous === 'later') return deferred;
  if (direct && !question && closedTopic.test(last))
    return {floor:'neutral',action:'consider',reason:'你明确说这件事已经聊完。'};
  if (previous === 'listening')
    return {floor:'listening',action:'listen',reason:'还没有听到你收尾，先顺着当前话题。'};
  return {floor:'neutral',action:'respond',reason:'继续回应你这轮说的事。'};
}
