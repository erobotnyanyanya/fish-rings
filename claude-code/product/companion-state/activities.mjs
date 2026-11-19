import {createHash, randomUUID} from 'node:crypto';

import {compareActivities} from '../../../dist/plugin/claude-code/product/companion-state/activity-choice.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => { throw Error(code); };
const text = (value, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('activity_invalid');
  return value.trim();
};
const terminal = new Set(['completed', 'cancelled']);

// This executor performs an actual local operation: it assembles a source-backed
// worksheet from the selected plan; completing the card does not establish a learned skill.
export async function recordExploration({request, signal}) {
  signal.throwIfAborted();
  return {
    format: 'local-exploration-card-v1', localOnly: true, modelDispatched: false,
    title: request.plan.title, question: request.plan.question,
    sources: request.sources,
    nextQuestions: [
      `关于“${request.interest.title}”，原话明确说了什么？`,
      '哪部分还只是猜测，需要由下一次观察核对？',
      request.feedback?.note || '下一次可以从哪个小问题继续？',
    ],
    completion: '已整理一张带来源的探索卡；没有完成现实活动，也不表示学会了新技能。',
  };
}

export function createActivities({db, clock, sources, binding, interest, settings, diaryStep,
  gate, reserve, bump, revision, executor = recordExploration, timeoutMs = 10000, checkpoint = () => {}}) {
  db.exec(`CREATE TABLE IF NOT EXISTS companion_activities(
    id TEXT PRIMARY KEY, channel TEXT NOT NULL, topic TEXT NOT NULL,
    anchor TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(channel,topic,anchor));
    CREATE INDEX IF NOT EXISTS companion_activity_channel ON companion_activities(channel);
    CREATE TABLE IF NOT EXISTS companion_activity_attempts(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_activity_log(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_activity_choices(
    signature TEXT PRIMARY KEY, origin TEXT NOT NULL, selected TEXT, basis TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_current_activity_choice(origin TEXT PRIMARY KEY, signature TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS companion_choice_selected ON companion_activity_choices(origin,selected);
    CREATE INDEX IF NOT EXISTS companion_activity_pending ON companion_activities(channel,json_extract(data,'$.originChannel'))
      WHERE json_extract(data,'$.status')='suggested';
    CREATE TABLE IF NOT EXISTS companion_activity_operations(
    id TEXT PRIMARY KEY, signature TEXT NOT NULL, result TEXT NOT NULL);`);
  let closed = false, active = null, automaticCursor = 0;
  const put = job => db.prepare('UPDATE companion_activities SET data=? WHERE id=?').run(JSON.stringify(job), job.id);
  const get = id => {
    const row = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(text(id, 100));
    if (!row) fail('activity_missing');
    return JSON.parse(row.data);
  };
  const log = (job, kind, extra = {}) => db.prepare('INSERT INTO companion_activity_log(job_id,data) VALUES(?,?)')
    .run(job.id, JSON.stringify({kind, at: clock(), revision: job.revision, ...extra}));
  const save = (job, kind, extra) => db.transaction(() => { put(job); log(job, kind, extra); bump(job.channel); })();
  const operation = input => {
    const id = text(input.operationId, 160), signature = digest(input);
    const row = db.prepare('SELECT * FROM companion_activity_operations WHERE id=?').get(id);
    if (row && row.signature !== signature) fail('activity_conflict');
    return {id, signature, result: row ? JSON.parse(row.result) : null};
  };
  const remember = (op, result) => db.prepare('INSERT INTO companion_activity_operations VALUES(?,?,?)')
    .run(op.id, op.signature, JSON.stringify(result));
  const receipt = job => ({id: job.id, status: job.status, revision: job.revision});
  const updateAttempt = (seq, attempt) => db.prepare('UPDATE companion_activity_attempts SET data=? WHERE seq=?')
    .run(JSON.stringify(attempt), seq);
  for (const row of db.prepare("SELECT data FROM companion_activities WHERE json_extract(data,'$.status')='running'").all()) {
    const job = JSON.parse(row.data); job.status = 'interrupted'; job.revision++;
    save(job, 'restart_interrupted');
  }

  function scoped(input) {
    const job = get(input.id);
    if ((job.diaryTurnId && job.originChannel !== (input.channel ?? 'local')) || job.channel !== binding(input.channel ?? 'local').stateChannel) fail('activity_missing');
    return job;
  }
  async function guard(job) {
    const version = revision(job.channel);
    if (digest(binding(job.originChannel)) !== job.bindingHash) fail('activity_stale');
    const current = await interest(job.channel, job.interestKey);
    if (!current?.affectsResponse || current.choice.revision !== job.choiceRevision) fail('activity_interest_paused');
    const diary = job.diaryTurnId ? await diaryStep(job.diaryTurnId, job.originChannel, job.interestKey) : null;
    if (job.diaryTurnId && !diary?.question) fail('activity_stale');
    const head = await sources.head(), originals = [];
    for (const id of job.sourceIds) {
      const source = await sources.original(id);
      if (source.corrected) fail('activity_stale');
      originals.push(source);
    }
    if (head !== await sources.head()) fail('activity_stale');
    if (digest(binding(job.originChannel)) !== job.bindingHash || version !== revision(job.channel)) fail('activity_stale');
    return {originals,diary};
  }
  async function available(job) { try { await guard(job); return true; } catch { return false; } }

  async function recentDiary(channel, current) {
    for (const observation of current.history) {
      if (observation.confidence === 'low') continue;
      if (['cooling','pause','frustration'].includes(observation.signal)) break;
      const match = /^post-turn:([a-f0-9]{64})$/.exec(observation.operationId);
      const entry = match && await diaryStep(match[1], channel, current.key);
      if (entry && observation.sourceIds.includes(entry.sourceId)) return {...entry, turnId:match[1]};
      if (observation.signal === 'resume') break;
    }
    return null;
  }

  async function propose(channel, candidates) {
    if (closed) return;
    const bound = binding(channel);
    for (const candidate of candidates.slice(0, 5)) {
      const current = await interest(bound.stateChannel, candidate.key);
      if (!current?.affectsResponse || !current.sourceIds.length) continue;
      const previousRow = db.prepare('SELECT data FROM companion_activities WHERE channel=? AND topic=? ORDER BY rowid DESC LIMIT 1')
        .get(bound.stateChannel, candidate.key);
      let previous = previousRow ? JSON.parse(previousRow.data) : null;
      let sameBinding = previous && digest(binding(previous.originChannel)) === previous.bindingHash;
      let replaced = null, latestDiary = null;
      if (previous && sameBinding && previous.choiceRevision === current.choice.revision) {
        if (previous.status === 'suggested' && previous.originChannel === channel && (!bound.partnerId || previous.diaryTurnId) && previous.plan.planningMethod !== 'owner-feedback-v1') {
          latestDiary = await recentDiary(channel,current);
          if (!latestDiary?.turnId || latestDiary.pending || latestDiary.turnId === previous.diaryTurnId || latestDiary.question === previous.plan.question) continue;
          replaced = previous;
          previous = replaced.previousId ? get(replaced.previousId) : null;
          sameBinding = previous && digest(binding(previous.originChannel)) === previous.bindingHash;
        } else if (!terminal.has(previous.status) || previous.status === 'completed' && !previous.feedback) continue;
      }
      const observation = current.history.find(e => e.confidence !== 'low');
      const lastObservation = observation?.id;
      // Only carry private feedback forward while its diary can still be read here.
      const canInherit = previous && sameBinding && (!previous.diaryTurnId || previous.originChannel === channel && await available(previous));
      const feedback = canInherit && (!previous.diaryTurnId || previous.feedback?.kind === 'adjust') ? previous.feedback : null;
      const adjust = feedback?.kind === 'adjust';
      const fromDiary = adjust ? null : latestDiary ?? await recentDiary(channel, current);
      if (fromDiary?.pending) continue;
      const diaryTurnId = adjust ? previous.diaryTurnId : fromDiary?.turnId;
      const sourceIds = adjust && previous.diaryTurnId ? previous.sourceIds : fromDiary ? [fromDiary.sourceId] : [];
      const anchor = digest({lastObservation:diaryTurnId ?? lastObservation, choiceRevision: current.choice.revision, stateChannel:bound.stateChannel,
        supersededBinding: previous && !sameBinding ? previous.id : null,
        adjustment: feedback?.kind === 'adjust' ? feedback.id : null});
      if (db.prepare('SELECT 1 FROM companion_activities WHERE channel=? AND topic=? AND anchor=?')
        .get(bound.stateChannel, candidate.key, anchor)) continue;
      const plan = {
        action: 'exploration_card', title: `为${current.title}整理一个小问题`.slice(0, 100),
        question: adjust ? feedback.note : fromDiary?.question ?? `我想从“${current.title}”的现有原话中，找一个值得继续问的小问题。`,
        why: current.note, successCriterion: '生成一张可核对来源的探索卡',
        planningMethod: adjust ? 'owner-feedback-v1' : fromDiary ? 'diary-next-v1' : 'local-template-v1', realWorldCompletion: false,
      };
      const job = {id: randomUUID(), channel: bound.stateChannel, originChannel: channel,
        bindingHash: digest(bound), interestKey: candidate.key, interestTitle: current.title,
        choiceRevision: current.choice.revision, sourceIds: [...new Set([...sourceIds,...current.sourceIds])].slice(0, 8),
        anchor, plan, ...(diaryTurnId ? {diaryTurnId} : {}), previousId: canInherit ? previous.id : null, priorFeedback: feedback,
        status: 'suggested', revision: 0, createdAt: clock(), attempts: 0, result: null,
        feedback: null, error: null, automaticSend: false};
      try { await guard(job); } catch { continue; }
      db.transaction(() => {
        db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(job.id, job.channel, job.interestKey, anchor, JSON.stringify(job));
        if (replaced) {
          replaced.status='cancelled'; replaced.revision++; put(replaced);
          log(replaced,'replanned_from_diary',{replacementId:job.id});
        }
        log(job, 'proposed', {planningMethod: plan.planningMethod}); bump(job.channel);
      })();
    }
  }

  async function list(channel, {before = Number.MAX_SAFE_INTEGER, limit = 20} = {}) {
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) fail('activity_invalid');
    const rows = db.prepare('SELECT rowid,data FROM companion_activities WHERE channel=? AND rowid<? AND (json_extract(data,\'$.diaryTurnId\') IS NULL OR json_extract(data,\'$.originChannel\')=?) ORDER BY rowid DESC LIMIT ?')
      .all(binding(channel).stateChannel, before, channel, limit + 1), items = [];
    for (const row of rows.slice(0, limit)) {
      const job = JSON.parse(row.data);
      items.push(await available(job) ? {...job, reason: gate(job.channel, job.attempts > 0), result: job.result ?
        {title: job.result.title, completion: job.result.completion, sha256: job.resultHash} : null} :
        {id: job.id, status: job.status, revision: job.revision, contentUnavailable: true});
    }
    return {items, next: rows.length > limit ? rows[limit - 1].rowid : null};
  }
  async function inspect(input) {
    const job = scoped(input);
    let checked;
    try { checked=await guard(job); } catch { return {id:job.id,status:job.status,contentUnavailable:true}; }
    const comparison = await lastChoice(input.channel ?? 'local', job.id);
    return {job,...(comparison ? {comparison} : {}),...(checked.diary?{diary:checked.diary}:{}), attempts: db.prepare('SELECT data FROM companion_activity_attempts WHERE job_id=? ORDER BY seq').all(job.id).map(r => JSON.parse(r.data)),
      history: db.prepare('SELECT data FROM companion_activity_log WHERE job_id=? ORDER BY seq').all(job.id).map(r => JSON.parse(r.data))};
  }
  async function context(channel) {
    const page = await list(channel, {limit: 20});
    const pointer = db.prepare('SELECT selected FROM companion_activity_choices JOIN companion_current_activity_choice USING(signature) WHERE companion_current_activity_choice.origin=?').get(channel);
    const visible = page.items.filter(j => !j.contentUnavailable && j.status !== 'cancelled');
    let picked = null;
    if (pointer) {
      const row = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(pointer.selected);
      const job = row && JSON.parse(row.data);
      if (job?.status === 'suggested' && await lastChoice(channel,job.id)) picked = job;
    }
    const ordered = picked ? [picked,...visible.filter(j=>j.id!==picked.id)] : visible;
    return ordered.slice(0, 3)
      .map(j => ({id: j.id, title: j.plan.title, ...(j.id === picked?.id ? {preferred:true,question:j.plan.question} : {}), ...(j.diaryTurnId ? {diaryLinked:true,question:j.plan.question} : {}), status: j.status, sourceIds: j.sourceIds,
        result: j.result, feedback: j.feedback, localOnly: true, skillLearned: false}));
  }

  async function start(input) {
    const op = operation(input); if (op.result) return op.result;
    if (closed) fail('activity_closed');
    if (active) fail('activity_busy');
    const job = scoped(input);
    if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (!['suggested', 'failed', 'interrupted'].includes(job.status)) fail('activity_retry_invalid');
    if (job.attempts >= 3) fail('activity_retry_limit');
    if (!['normal', 'fail_once'].includes(input.rehearsal ?? 'normal')) fail('activity_invalid');
    await guard(job);
    const reason = gate(job.channel, job.attempts > 0); if (reason !== 'eligible') return {id: job.id, reason};
    job.status = 'running'; job.revision++; job.attempts++; job.error = null;
    const result = receipt(job), p = digest(settings());
    db.transaction(() => { put(job); log(job, 'started'); reserve(job); bump(job.channel); remember(op, result); })();
    const controller = new AbortController();
    const running = {id: job.id, controller, promise: null}; active = running;
    running.promise = run(job, p, controller, input.rehearsal ?? 'normal').finally(() => { if (active === running) active = null; });
    return result;
  }
  async function run(job, policyHash, controller, rehearsal) {
    let attempt, seq, timer;
    const signal = controller.signal;
    try {
      const {originals} = await guard(job); signal.throwIfAborted();
      const captured = originals.map(o => ({id: o.eventId, text: o.text.slice(0, 4000), truncated: o.text.length > 4000, sha256: digest(o.text)}));
      const request = {format: 'interest-activity-request-v1', plan: job.plan,
        interest: {key: job.interestKey, title: job.interestTitle}, sources: captured,
        feedback: job.priorFeedback, tools: [], network: false};
      const previous = db.prepare("SELECT data FROM companion_activity_attempts WHERE job_id=? AND json_extract(data,'$.received') IS NOT NULL ORDER BY seq DESC LIMIT 1").get(job.id);
      const received = previous ? JSON.parse(previous.data) : null;
      attempt = {number: job.attempts, at: clock(), request, requestHash: digest(request), received: null, status: 'running', rehearsal, executor: 'local-recorder'};
      seq = Number(db.prepare('INSERT INTO companion_activity_attempts(job_id,data) VALUES(?,?)').run(job.id, JSON.stringify(attempt)).lastInsertRowid);
      let artifact;
      if (received && received.requestHash === attempt.requestHash) {
        artifact = received.received; attempt.reusedReceivedResult = true;
      } else {
        if (rehearsal === 'fail_once' && job.attempts === 1) fail('activity_rehearsal_failure');
        const timeout = new Promise((_, reject) => {
          const abort = () => reject(signal.reason ?? Error('activity_cancelled'));
          signal.addEventListener('abort', abort, {once: true});
          timer = setTimeout(() => controller.abort(Error('activity_timeout')), timeoutMs);
        });
        artifact = await Promise.race([executor({request, signal}), timeout]);
        signal.throwIfAborted();
        // The closed offline executor may only return the requested worksheet,
        // with exactly the captured sources. A forged skill claim is rejected.
        if (JSON.stringify(artifact) !== JSON.stringify(await recordExploration({request, signal}))) fail('activity_result_invalid');
      }
      attempt.received = artifact; attempt.status = 'received'; updateAttempt(seq, attempt);
      await checkpoint('received', job.id);
      const version = revision(job.channel);
      await guard(job); signal.throwIfAborted();
      if (version !== revision(job.channel)) fail('activity_stale');
      if (digest(settings()) !== policyHash) fail('activity_stale');
      const current = get(job.id);
      if (current.status !== 'running' || current.revision !== job.revision) fail('activity_stale');
      job.result = artifact; job.resultHash = digest(artifact); job.completedAt = clock();
      job.status = 'completed'; job.revision++;
      attempt.status = 'completed'; attempt.finishedAt = clock();
      db.transaction(() => { put(job); updateAttempt(seq, attempt); log(job, 'completed', {resultHash: job.resultHash}); bump(job.channel); })();
    } catch (error) {
      const current = get(job.id);
      if (attempt) { attempt.status = current.status === 'cancelled' ? 'cancelled' : 'failed'; attempt.error = String(error.message); updateAttempt(seq, attempt); }
      if (current.status === 'running' && current.revision === job.revision) {
        current.status = closed ? 'interrupted' : 'failed'; current.error = String(error.message); current.revision++;
        save(current, current.status);
      }
    } finally { clearTimeout(timer); }
  }
  function cancel(input) {
    const op = operation(input); if (op.result) return op.result;
    const job = scoped(input); if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (terminal.has(job.status)) fail('activity_retry_invalid');
    job.status = 'cancelled'; job.revision++;
    const result = receipt(job);
    db.transaction(() => { put(job); log(job, 'cancelled'); bump(job.channel); remember(op, result); })();
    if (active?.id === job.id) active.controller.abort(Error('activity_cancelled'));
    return result;
  }
  async function feedback(input) {
    const op = operation(input); if (op.result) return op.result;
    const job = scoped(input); if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (job.status !== 'completed' || job.feedback) fail('activity_feedback_invalid');
    if (!['helpful', 'adjust', 'not_useful'].includes(input.kind)) fail('activity_invalid');
    await guard(job);
    job.feedback = {id: randomUUID(), kind: input.kind, note: text(input.note, 600),
      at: clock(), origin: 'owner_report', skillLearned: false};
    job.revision++;
    const result = receipt(job);
    db.transaction(() => { put(job); log(job, 'feedback', {feedback: job.feedback}); bump(job.channel); remember(op, result); })();
    return result;
  }
  async function choiceEvidence(job, channel) {
    if (job.originChannel !== channel || job.channel !== binding(channel).stateChannel) return null;
    let checked;
    try { checked = await guard(job); } catch { return null; }
    let previous = job.previousId ? get(job.previousId) : null;
    if (previous && (previous.originChannel !== channel || !await available(previous))) previous = null;
    const feedback = previous?.feedback;
    const usesAdjustment = job.plan.planningMethod === 'owner-feedback-v1';
    if (usesAdjustment && (!feedback || feedback.id !== job.priorFeedback?.id)) return null;
    const original = checked.originals[0];
    return {
      id: job.id, title: job.interestTitle, question: job.plan.question, usesAdjustment,
      diaryQuestion: checked.diary?.question ?? null, diaryQuotes: checked.diary?.evidence ?? [],
      source: original ? {id:original.eventId, excerpt:original.text.slice(0,400), truncated:original.text.length>400} : null,
      earlierQuestion: previous?.plan.question ?? null, outcome: previous?.status ?? null,
      completion: previous?.result?.completion ?? null, feedback: feedback ? {kind:feedback.kind,note:feedback.note} : null,
    };
  }

  async function choose(channel) {
    const stateChannel = binding(channel).stateChannel, version = revision(stateChannel), head = await sources.head();
    const rows = db.prepare(`SELECT data FROM companion_activities WHERE channel=? AND json_extract(data,'$.originChannel')=?
      AND json_extract(data,'$.status')='suggested' ORDER BY rowid`).all(stateChannel,channel);
    const candidates = [];
    for (const row of rows) {
      const evidence = await choiceEvidence(JSON.parse(row.data), channel);
      if (evidence) candidates.push(evidence);
    }
    if (version !== revision(stateChannel) || head !== await sources.head()) fail('activity_stale');
    const comparison = compareActivities(candidates);
    db.transaction(() => {
      const pointer = db.prepare('SELECT signature FROM companion_current_activity_choice WHERE origin=?').get(channel);
      if (!comparison.selectedId) {
        if (pointer) { db.prepare('DELETE FROM companion_current_activity_choice WHERE origin=?').run(channel); bump(stateChannel); }
        return;
      }
      // Save only references and fingerprints. Reopen every source before displaying an old comparison.
      const {selectedId,tied,ordered} = comparison;
      const basis = {selectedId,tied,entries:ordered.map(({level,why,...evidence}) =>
        ({id:evidence.id,hash:digest(evidence),level,why}))};
      const signature = digest(['activity-choice-v1',binding(channel),basis]);
      db.prepare('INSERT OR IGNORE INTO companion_activity_choices VALUES(?,?,?,?)')
        .run(signature,channel,comparison.selectedId,JSON.stringify(basis));
      if (pointer?.signature !== signature) {
        db.prepare('INSERT OR REPLACE INTO companion_current_activity_choice VALUES(?,?)').run(channel,signature);
        bump(stateChannel);
      }
    })();
    return comparison;
  }

  async function lastChoice(channel, id) {
    const row = db.prepare('SELECT basis FROM companion_activity_choices WHERE origin=? AND selected=? ORDER BY signature=(SELECT signature FROM companion_current_activity_choice WHERE origin=companion_activity_choices.origin) DESC,rowid DESC LIMIT 1').get(channel,id);
    if (!row) return null;
    const stateChannel = binding(channel).stateChannel, version = revision(stateChannel), head = await sources.head();
    const {selectedId,tied,entries} = JSON.parse(row.basis);
    const ordered = [];
    for (const entry of entries) {
      const item = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(entry.id);
      const evidence = item && await choiceEvidence(JSON.parse(item.data),channel);
      if (!evidence || digest(evidence) !== entry.hash) return null;
      ordered.push({...evidence,level:entry.level,why:entry.why});
    }
    if (version !== revision(stateChannel) || head !== await sources.head()) return null;
    return {selectedId,tied,ordered};
  }

  async function tick() {
    if (closed || active || !settings().localActivities) return;
    const rows = db.prepare("SELECT rowid,channel,json_extract(data,'$.originChannel') AS origin FROM companion_activities WHERE rowid>? AND json_extract(data,'$.status')='suggested' ORDER BY rowid LIMIT 100").all(automaticCursor);
    const considered = new Set();
    for (const row of rows) {
      automaticCursor = row.rowid;
      if (gate(row.channel) !== 'eligible' || considered.has(row.origin)) continue;
      considered.add(row.origin);
      const {selectedId} = await choose(row.origin);
      if (!selectedId) continue;
      const job = get(selectedId);
      await start({id:job.id,channel:row.origin,expectedRevision:job.revision,operationId:'auto-activity-'+job.id});
      automaticCursor=0; return;
    }
    if(rows.length<100)automaticCursor=0;
  }
  return {propose, choose, list, inspect, context, start, cancel, feedback, tick,
    async wait(id) { if (active?.id === id) await active.promise; return receipt(get(id)); },
    async close() { closed = true; if (active) { active.controller.abort(Error('activity_closed')); await active.promise; } },
  };
}
