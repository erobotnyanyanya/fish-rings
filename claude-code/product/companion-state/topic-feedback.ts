/** Per-turn aliases only refer to plans actually present in the conversation. */
export type TopicChoice = { id: string; revision: number };
type AvailableTopic = { id: string; title: string; topicRevision?: number };

export function currentChoices(captured: TopicChoice[] = [], available: AvailableTopic[] = []) {
  return captured.flatMap(choice => {
    const item = available.find(goal => goal.id === choice.id && (goal.topicRevision ?? 0) === choice.revision);
    return item ? [{...choice, title:item.title}] : [];
  });
}
export type TopicResponse = { target: string; revision: number; action: 'continue' | 'later' | 'change'; minutes?: number; quote: string };
type Dialogue = { role: string; ref: string; text: string };

export function copyChoices(value: unknown): TopicChoice[] {
  if (!Array.isArray(value) || value.length > 2) throw Error('post_turn_invalid');
  return value.map((item, index) => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 ||
        !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        value.slice(0, index).some(other => other.id === item.id)) throw Error('post_turn_invalid');
    return { id: item.id, revision: item.revision };
  });
}

export function readTopicResponse(value: unknown, choices: TopicChoice[], dialogue: Dialogue[]): TopicResponse | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw Error('evaluation_output_invalid');
  const {target, action, minutes, sourceRef, quote} = value as Record<string, unknown>;
  const index = choices.findIndex((_, i) => target === 'G' + (i + 1));
  const source = dialogue.find(line => line.ref === sourceRef && line.role === 'user');
  if (index < 0 || !source || typeof quote !== 'string' || !quote.trim() ||
      quote.length > 400 || !source.text.includes(quote)) throw Error('evaluation_unknown_source');
  if (action !== 'continue' && action !== 'later' && action !== 'change') throw Error('evaluation_output_invalid');
  if (action === 'later') {
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080) throw Error('evaluation_output_invalid');
  } else if (minutes != null) throw Error('evaluation_output_invalid');
  const choice = choices[index];
  return {target:choice.id, revision:choice.revision, action, ...(typeof minutes === 'number' ? {minutes} : {}), quote};
}

export type RepairStep='open'|'pause'|'resume'|'close';
export const repairLabels:Record<RepairStep,string>={open:'有个误会想谈清',pause:'对方想先放一放',resume:'对方愿意接着谈',close:'对方表示这次已谈清'};

export function readRepair(value:unknown, prior:RepairStep|null, dialogue:Dialogue[]) {
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value))throw Error('evaluation_invalid_repair');
  const {step,sourceRef,quote}=value as Record<string,unknown>;
  const line=dialogue.find(m=>m.role==='user'&&m.ref===sourceRef);
  if(typeof quote!=='string'||!quote.trim()||quote.length>250||!line?.text.includes(quote))throw Error('evaluation_invalid_repair');
  if(step==='open' && (prior===null||prior==='close') ||
     step==='pause' && (prior==='open'||prior==='resume') ||
     step==='resume' && prior==='pause' ||
     step==='close' && (prior==='open'||prior==='pause'||prior==='resume'))return {step,quote,sourceRef:line.ref};
  throw Error('evaluation_invalid_repair');
}

type Intent = {
  id: string; status: string; dueAt: number; expiresAt: number; topicRevision?: number;
  topicHoldUntil?: number; topicOriginalDueAt?: number; draft: string | null; considerAfter?: number; preparedAt: number | null
};

/** Mutate only the selected intent. A later owner edit wins over a delayed evaluation. */
export function adjustTopic(intent: Intent, action: TopicResponse['action'], at: number, minutes?: number) {
  const originalDue = intent.topicOriginalDueAt ?? intent.dueAt;
  intent.topicRevision = (intent.topicRevision ?? 0) + 1;
  intent.draft = null;
  intent.preparedAt = null;
  delete intent.considerAfter;
  delete intent.topicHoldUntil;
  intent.dueAt = originalDue;
  delete intent.topicOriginalDueAt;
  if (action === 'change') {
    intent.status = 'on_hold';
    return;
  }
  intent.status = 'waiting';
  if (action === 'later') {
    if (minutes === undefined) throw Error('agency_invalid');
    intent.topicOriginalDueAt = originalDue;
    intent.topicHoldUntil = at + minutes * 60_000;
    intent.dueAt = Math.max(intent.dueAt, intent.topicHoldUntil);
  }
  intent.expiresAt = Math.max(intent.expiresAt, intent.dueAt + 86_400_000);
}
