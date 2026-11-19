// A local, reproducible comparison of activities that have already passed visibility checks.
type Evidence = {
  id: string;
  diaryQuestion: string | null;
  earlierQuestion: string | null;
  outcome: string | null;
  feedback: {kind: string; note: string} | null;
  usesAdjustment: boolean;
};

function priority(item: Evidence) {
  const newDirection = Boolean(item.diaryQuestion && item.diaryQuestion !== item.earlierQuestion);
  if (item.usesAdjustment && item.feedback?.kind === 'adjust')
    return {level: 5, why: '上次做完后，你具体说了下次该怎么改，这张卡已经照着改了。'};
  if (item.feedback?.kind === 'not_useful' && !newDirection)
    return {level: 0, why: '你说上次没帮上忙，目前也没有不同的做法，先放一放。'};
  if (newDirection)
    return {level: 4, why: '日记里留下了一个具体想试的新问题。'};
  if (item.feedback?.kind === 'helpful')
    return {level: 3, why: '上次的探索卡得到你的肯定，可以顺着这条线继续。'};
  if (!item.outcome)
    return {level: 2, why: '这个兴趣已经采用，这里还没有可参考的上次结果，值得先试一次。'};
  if (item.outcome === 'cancelled')
    return {level: 1, why: '上次取消了这件事，还没有新的具体打算。'};
  return {level: 1, why: '上次已经整理过探索卡，这次还没有更具体的新方向。'};
}

// Input order is the durable order in which suggestions were made.
export function compareActivities<T extends Evidence>(items: T[]) {
  const ordered = items.map(item => ({...item, ...priority(item)})).sort((a, b) => b.level - a.level);
  const first = ordered[0];
  return {
    selectedId: first && first.level > 0 ? first.id : null,
    tied: Boolean(first && first.level > 0 && first.level === ordered[1]?.level),
    ordered,
  };
}
