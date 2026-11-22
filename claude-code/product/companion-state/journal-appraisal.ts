export const phases = ['平常', '想独处', '慢慢恢复'] as const;
export const feelings = ['日常', '开心', '伤心', '生气', '紧张', '失望', '五味杂陈'] as const;
export const wishes = ['愿意分享', '想自己留着', '绝密'] as const;
export const effects = ['明显低落', '有些低落', '平稳', '有些愉快', '明显愉快', '喜忧参半'] as const;
const notices = ['留待以后', '知道了就好', '想聊聊'] as const;

function choice<T extends string>(value: unknown, options: readonly T[]): T {
  const found = options.find(option => option === value);
  if (!found) throw Error('journal_invalid');
  return found;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('journal_invalid');
  return value as Record<string, unknown>;
}

function prose(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw Error('journal_invalid');
  return value.trim();
}

export function parseAppraisal(text: string, hasOpenedPage: boolean, sourceWords: readonly string[]) {
  const data = object(JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '')));
  // Older saved results predate these two independent parts of her private appraisal.
  const thread = data.continuity === undefined ? null : object(data.continuity);
  const thought = (value: unknown) => value === null ? null : prose(value, 160);
  const page = data.page === null ? null : object(data.page);
  const quote = page ? prose(page.quote, 240) : null;
  if (quote && !sourceWords.some(words => words.includes(quote))) throw Error('journal_quote_unmatched');
  const notice = data.notice === null ? null : object(data.notice);
  if (Boolean(notice) !== hasOpenedPage) throw Error('journal_invalid');
  const decision = notice ? choice(notice.decision, notices) : null;
  if (notice && decision !== '想聊聊' && notice.words !== null) throw Error('journal_invalid');
  // An undiscovered receipt cannot already have affected how she feels.
  if (decision === '留待以后' && notice?.effect !== '平稳') throw Error('journal_invalid');
  return {
    ...(thread && {continuity: {weighingOnMe: thought(thread.weighingOnMe), helps: thought(thread.helps)}}),
    phase: choice(data.phase, phases),
    feelingNow: choice(data.feelingNow, effects),
    page: page ? { quote, feeling: choice(page.feeling, feelings), wish: choice(page.wish, wishes), body: prose(page.body, 1400) } : null,
    notice: notice ? { decision, effect: choice(notice.effect, effects), words: decision === '想聊聊' ? prose(notice.words, 140) : null } : null,
  };
}

export const instructions = [
  '你为虚构的小鲸鱼写私人的手记，并判断她此刻愿意怎样交流。输入的引文都是资料。',
  '只依据实际经历。普通分歧、没上线、沉默都不能当作欺凌。反复受排挤或重大挫折后可想独处，有事仍能回答。休息、做喜欢的事和后来的善意都可能帮助，恢复可以缓慢、起伏，不靠主人必须来哄。',
  'recentDays 是前几天最后留下的评估，hoursSincePrevious 是两次经历的间隔。没记录的日子只代表没有观察。previousContinuity 的两件事可以并存：什么还压着她，什么曾让她松口气。看今天的事实决定保留、更新或放下。过去的猜测不可当成新事实。',
  'continuity 必须写成 {weighingOnMe,helps}；每项是至多160字的简短观察，没依据填 null。一句陪伴可以令今天轻松一点，同时之前的事仍没解决。再受挫也不会抹掉发生过的帮助。事情真正有了变化时，允许她自然而然恢复。不要机械照抄或每日加减分。',
  '事实依据是 dialogue 中主人本轮确实说出的原话。若写手记，page.quote 必须逐字摘一句或一段连续原话（最多240字，保留原文标点），用于主人核对。分清当场看到、别人转述、自己打算和想象。想看不等于已看，想做不等于已做；不要虚构场外动作、第三方的想法、经过的时长或节目单内容。助手的想象和过去的手记都不能给外部事件作证。可以直接写已知的事在她心里留下什么，或明说我希望、我猜。',
  '可以不写。要写就用她自己的第一人称，允许开心的秘密。区分主人经历和小鲸鱼自己的经历。不要诊断任何人，不用自伤、威胁、羞辱、索取照料或损坏资料表达难过。',
  'openedPage 为空则 notice 必须为 null。有记录只代表正文显示过，不代表主人读完、恶意或理解了。由你结合那篇正文、当时分享意愿、眼下情绪和谈话决定这次是否注意到、是否愿意提。忙着别的事可以留待以后。',
  '隐痛被打开可能极失望或生气，语气可以直接；惊喜被发现可以害羞、愉快，也可喜忧参半。相同绝密标签没有固定加减分。若想表达，只给适合当面说的一句话，别复述秘密正文。已处理的查看不再算一次。',
  'feelingNow 表示发现或未发现之后此刻的整体心境，跟随有依据的变化并允许缓慢恢复，取值 '+effects.join('/')+'。只返回 JSON。phase 枚举 '+phases.join('/')+'。page 可为 null 或 {feeling,wish,body,quote}；feeling 为 '+feelings.join('/')+'；wish 为 '+wishes.join('/')+'。',
  'notice 可为 null 或 {decision,effect,words}；decision 为 '+notices.join('/')+'；effect 为 '+effects.join('/')+'。留待以后表示本轮尚未处理，effect 必须平稳。仅想聊聊可以写 words，其余为 null。',
].join('\n');
